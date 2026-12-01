import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_MAIL_PERMISSIONS, InMemoryEmailCache, InMemorySecretStore, createMailSpendMeter, deleteAllMailData, disconnectAccount, loadMailPermissions, saveMailPermissions, saveMailPrivacy, saveReviewWindow, withMailSpendCap,
  type DisconnectResult, type MailDataDeps, type MailPermissions, type MailPrivacy, type RemovableSettings, type ReviewWindow, type SpendMeter,
} from '@buildaharness/aielia'
import {
  AccountStore, AppleMailActions, ImapSignInError, reopenImapAccount, removeImapAccount, signInImap, tauriLocalMailSource, tauriScriptRunner,
  suggestImapSettings, type AccountPermissions, type AccountRecord, type AccountSettings, type ImapSuggestion, type AssistantConfig, type EmailProvider, type ImapSignInInput, type LocalMailActions, type LocalMailSource, type MailInvoke,
} from '@buildaharness/aielia'
import { appSwitchHandler, type AppId } from '../app-switch'
import { desktopEmailPlatform, type Invoke } from './desktop-platform'
import type { ILLMClient } from '@buildaharness/runtime'
import type { WorkbenchEvent } from '@buildaharness/aielia'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { createLocalMailbox } from './local-mode'
import { createRemoteMailbox } from './remote-mode'
import { MailSettings, type SettingsAccount } from './MailSettings'
import { loadLocalAccounts, loadLocalPrivacy, localAccountId, localStorageSettings, removeLocalAccountList, saveLocalAccounts, windowFor } from './email-settings-store'
import { AccountSwitches } from './AccountSwitches'
import { ConnectChooser, type ConnectRoute } from './ConnectChooser'
import './email.css'
import { ImapSignInForm } from './ImapSignInForm'
import { LocalMailSetup } from './LocalMailSetup'
import { monitorLog, startEmailMonitor } from './monitor'
import { SampleMailboxView } from './SampleMailboxView'
import '../write/write.css'

/** What the local-mail route needs from the desktop app. A test passes its own; the app builds it from Tauri's `invoke` when the user opens the setup. */
export interface LocalMailKit {
  source: LocalMailSource
  actions?: LocalMailActions
  listAccountNames?: () => Promise<Array<{ id: string; name: string }>>
  /** The server settings of the accounts in Apple Mail (no passwords), to fill in the sign-in form. */
  listImapSuggestions?: () => Promise<ImapSuggestion[]>
  openFullDiskAccessSettings?: () => void
  appName?: string
  revealApp?: () => void
  restartApp?: () => void
}

/** What the sign-in routes need from the desktop app: Rust's commands (keychain, mail servers) and a place for the account list (never secrets). A test passes its own. */
export interface RemoteMailKit { invoke: MailInvoke; settings: AccountSettings }

async function tauriRemoteKit(): Promise<RemoteMailKit | undefined> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return undefined
  const core = await import('@tauri-apps/api/core')
  return { invoke: core.invoke as MailInvoke, settings: localStorageSettings() }
}

/** A workbench event for the record: the long fields (what was sent to the model and what came back) are cut short. */
const briefly = (e: WorkbenchEvent): Record<string, unknown> => (e.kind === 'model_end' ? { kind: e.kind, n: e.n, label: e.label, ms: e.ms, prompt: e.prompt.slice(0, 300), response: e.response.slice(0, 300) } : { ...e })

async function tauriLocalKit(): Promise<LocalMailKit> {
  const core = await import('@tauri-apps/api/core')
  const invoke = core.invoke as Invoke
  const actions = new AppleMailActions(tauriScriptRunner(invoke))
  const appName = await import('@tauri-apps/api/app').then((m) => m.getName(), () => undefined)
  return {
    source: tauriLocalMailSource(invoke), actions, listAccountNames: () => actions.listAccounts(),
    listImapSuggestions: async () => (await actions.listAccountDetails()).map(suggestImapSettings),
    openFullDiskAccessSettings: () => { void invoke('mail_local_open_privacy_settings', { pane: 'full_disk_access' }) },
    ...(appName ? { appName } : {}),
    revealApp: () => { void invoke('mail_local_reveal_app') },
    restartApp: () => { void invoke('mail_local_restart_app') },
  }
}

/**
 * Email as a screen of the desktop app. It uses the app's own model connection (no second sign-in) and reaches mail only through Rust commands
 * (network and secrets behind the F7 interfaces). Loaded only when opened (see App.tsx). It opens on the sample mailbox. "Connect" offers the mail Apple Mail
 * already has on this computer (no second sign-in, read-only); the sign-in route is not wired in the desktop app yet and says so.
 */
export default function EmailHost({ config, onClose, onSwitch, localKit, remoteKit }: { config: AssistantConfig; onClose: () => void; onSwitch?: (target: AppId) => void; localKit?: LocalMailKit; remoteKit?: RemoteMailKit }): React.JSX.Element {
  const [mailbox, setMailbox] = useState<SampleMailbox | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [kit, setKit] = useState<LocalMailKit | undefined>()
  const [setup, setSetup] = useState(false)
  const [connect, setConnect] = useState<'none' | 'chooser' | 'imap'>('none')
  const [remoteKitState, setRemoteKit] = useState<RemoteMailKit | undefined>(remoteKit)
  const [saved, setSaved] = useState<AccountRecord[]>([])
  const remote = useRef(new Map<string, { rec: AccountRecord; provider: EmailProvider }>())
  const [notice, setNotice] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [, setSwitchVersion] = useState(0)
  // Everything the user sets on the Email screen is kept here (a test passes its own through `remoteKit`).
  const [settings] = useState<RemovableSettings>(() => remoteKit?.settings ?? localStorageSettings())
  const meter = useRef<SpendMeter>()
  const permissionsRef = useRef<MailPermissions>(DEFAULT_MAIL_PERMISSIONS)
  const [permissions, setMailPermissions] = useState<MailPermissions>(DEFAULT_MAIL_PERMISSIONS)
  const [settingsAccounts, setSettingsAccounts] = useState<SettingsAccount[]>([])
  const [mailboxVersion, setMailboxVersion] = useState(0)
  // Only the newest mailbox being read may be shown: a setting changed while one is loading supersedes it.
  const generation = useRef(0)
  const factsCheck = useCallback(() => permissionsRef.current.checkDraftFacts !== false, [])
  const [llm, setLlm] = useState<ILLMClient | undefined>()
  const [activity, setActivity] = useState<WorkbenchEvent[]>([])

  // A supervised test session can switch on a record of what is done here (only when the app was started with the monitor path; see monitor.ts).
  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return undefined
    let stop: (() => void) | undefined, gone = false
    void import('@tauri-apps/api/core').then(async (core) => { const s = await startEmailMonitor(core.invoke as Invoke); if (gone) s?.(); else stop = s }, () => undefined)
    return () => { gone = true; stop?.() }
  }, [])

  useEffect(() => {
    let live = true
    // The platform is built first so a missing Tauri plugin is reported here, not later in the middle of mail work.
    desktopEmailPlatform(config)
      .then(async (p) => {
        const m = await createMailSpendMeter(settings, { backend: config.llmBackend, model: config.model })
        const saved = await loadMailPermissions(settings)
        if (live) {
          meter.current = m
          permissionsRef.current = saved
          setMailPermissions(saved)
          // Every model call of the Email screen goes through this one capped client: counted by type, and none starts past the cap.
          setLlm(p.llm ? withMailSpendCap(p.llm, m, () => permissionsRef.current.spendCapUsd) : undefined)
        }
        return createSampleMailbox()
      })
      .then((s) => { if (live) setMailbox(s) }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [config, settings])

  const openSetup = useCallback(async () => {
    setNotice(undefined)
    try {
      const rk = remoteKitState ?? (await tauriRemoteKit())
      if (rk) {
        setRemoteKit(rk)
        setSaved(await new AccountStore(rk.settings).list())
        setKit(localKit ?? (await tauriLocalKit().catch(() => undefined)))
        setConnect('chooser'); setSetup(true)
        return
      }
      setKit(localKit ?? (await tauriLocalKit())); setSetup(true)
    } catch (e) { setNotice(`Reading the mail on this computer is not available: ${e instanceof Error ? e.message : String(e)}`) }
  }, [localKit, remoteKitState])

  const [chosen, setChosen] = useState<{ ids: string[]; labels: Record<string, string>; active: string } | undefined>()
  const loaded = useRef(new Map<string, SampleMailbox>())

  /** One account at a time: its own folders, its own review, no ambiguity about which mail Aielia is looking at. Each is read once and kept. */
  const openAccount = async (id: string): Promise<void> => {
    const gen = ++generation.current
    const r = remote.current.get(id)
    if (r) { await openRemote(r.rec, r.provider); return }
    if (!kit) return
    setBusy(true)
    setNotice(undefined)
    monitorLog('open_account', { account: id.slice(0, 8), model: llm ? 'connected' : 'none' })
    try {
      let box = loaded.current.get(id)
      if (!box) {
        setActivity([])
        const privacy = await loadLocalPrivacy(settings, id)
        const windowDays = await windowFor(settings, localAccountId(id))
        box = await createLocalMailbox({ source: kit.source, accountIds: [id], privacy, windowDays, factsCheck, ...(kit.actions ? { actions: kit.actions } : {}), ...(llm ? { llm } : {}), onEvent: (e) => { setActivity((a) => [...a.slice(-300), e]); monitorLog('workbench', briefly(e)) } })
        if (gen !== generation.current) return
        loaded.current.set(id, box)
      }
      setMailbox(box)
      setChosen((c) => (c ? { ...c, active: id } : c))
      setSetup(false)
      monitorLog('mailbox_ready', { account: id.slice(0, 8) })
    } catch (e) {
      monitorLog('use_accounts_failed', { error: e instanceof Error ? e.message : String(e) })
      setNotice(`Aielia could not read that mail: ${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  /** A signed-in account: its mailbox is read once and kept, like a local one. */
  const openRemote = async (rec: AccountRecord, provider: EmailProvider): Promise<void> => {
    const gen = ++generation.current
    setBusy(true)
    setNotice(undefined)
    monitorLog('open_account', { account: rec.id.slice(0, 8), route: rec.route, model: llm ? 'connected' : 'none' })
    try {
      let box = loaded.current.get(rec.id)
      if (!box) {
        setActivity([])
        box = await createRemoteMailbox({ provider, label: rec.displayName, windowDays: await windowFor(settings, rec.id, rec.windowDays), factsCheck, canMove: () => rec.permissions.move, ...(llm ? { llm } : {}), onEvent: (e) => { setActivity((a) => [...a.slice(-300), e]); monitorLog('workbench', briefly(e)) } })
        if (gen !== generation.current) return
        loaded.current.set(rec.id, box)
      }
      remote.current.set(rec.id, { rec, provider })
      setMailbox(box)
      setChosen((c) => {
        const ids = c ? [...new Set([...c.ids, rec.id])] : [rec.id]
        return { ids, labels: { ...(c?.labels ?? {}), [rec.id]: rec.displayName }, active: rec.id }
      })
      setSetup(false); setConnect('none')
      monitorLog('mailbox_ready', { account: rec.id.slice(0, 8), route: rec.route })
    } catch (e) {
      monitorLog('use_accounts_failed', { error: e instanceof Error ? e.message : String(e) })
      setNotice(`Aielia could not read that mail: ${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  const signInWithImap = async (input: ImapSignInInput): Promise<void> => {
    if (!remoteKitState) throw new ImapSignInError('server_error', 'Signing in is not available here.')
    const { record, provider } = await signInImap({ invoke: remoteKitState.invoke, store: new AccountStore(remoteKitState.settings) }, input)
    setSaved((a) => [...a, record])
    await openRemote(record, provider)
  }

  const openSaved = async (id: string): Promise<void> => {
    const rec = saved.find((a) => a.id === id)
    if (!rec || !remoteKitState) return
    setBusy(true)
    try { await openRemote(rec, await reopenImapAccount(remoteKitState.invoke, rec)) }
    catch (e) { setNotice(`Could not open ${rec.displayName}: ${e instanceof Error ? e.message : String(e)}`); setBusy(false) }
  }

  // ---- the settings screen ------------------------------------------------------------------------------------------

  const accountStore = (): AccountStore | undefined => (remoteKitState ? new AccountStore(remoteKitState.settings) : undefined)

  /** What the shared data controls need. A signed-in account's "token" is its password, which only Rust holds. */
  const dataDeps = (): MailDataDeps => ({
    cache: new InMemoryEmailCache(), // mail is only held in memory: dropping the loaded mailbox is what removes it
    secrets: Object.assign(new InMemorySecretStore(), {
      delete: async (id: string) => {
        const store = accountStore()
        if (remoteKitState && store && (await store.get(id))) await removeImapAccount({ invoke: remoteKitState.invoke, store }, id)
      },
    }),
    settings,
    ...(meter.current ? { spend: meter.current } : {}),
  })

  const refreshSettings = async (): Promise<void> => {
    const kitNow = remoteKitState ?? (await tauriRemoteKit())
    if (kitNow && !remoteKitState) setRemoteKit(kitNow)
    const records = kitNow ? await new AccountStore(kitNow.settings).list() : []
    setSaved(records)
    const signed = await Promise.all(records.map(async (r): Promise<SettingsAccount> => ({
      id: r.id, address: r.address, provider: 'imap', reviewWindow: await windowFor(settings, r.id, r.windowDays),
      privacy: { aieliaMayRead: r.aieliaMayRead, excludedFolders: r.excludedFolders, excludedSenders: r.excludedSenders },
    })))
    const local = await Promise.all((await loadLocalAccounts(settings)).map(async (a): Promise<SettingsAccount> => ({
      id: localAccountId(a.id), address: a.label, provider: 'apple_mail', reviewWindow: await windowFor(settings, localAccountId(a.id)), privacy: await loadLocalPrivacy(settings, a.id),
    })))
    setSettingsAccounts([...signed, ...local])
  }

  const toggleSettings = (): void => {
    if (showSettings) { setShowSettings(false); return }
    void refreshSettings().then(() => setShowSettings(true), (e) => setNotice(`The settings could not be read: ${e instanceof Error ? e.message : String(e)}`))
  }

  /** The key a mailbox is kept under: a signed-in account's own id, or the mail program's id for a local one. */
  const mailboxKey = (accountId: string): string => (accountId.startsWith('local:') ? accountId.slice('local:'.length) : accountId)

  /** Read the account again so a changed setting is what the next task works with. */
  const reload = async (accountId: string): Promise<void> => {
    const key = mailboxKey(accountId)
    loaded.current.delete(key)
    if (chosen?.active !== key) return
    setMailboxVersion((v) => v + 1)
    await openAccount(key)
  }

  const showAccount = (id: string, patch: Partial<SettingsAccount>): void => setSettingsAccounts((all) => all.map((a) => (a.id === id ? { ...a, ...patch } : a)))
  const saveFailed = (e: unknown): void => setNotice(`That setting could not be applied: ${e instanceof Error ? e.message : String(e)}`)

  const changePrivacy = async (id: string, next: MailPrivacy): Promise<void> => {
    const before = settingsAccounts.find((a) => a.id === id)?.privacy
    if (JSON.stringify(before) === JSON.stringify(next)) return
    showAccount(id, { privacy: next })
    // The open provider's own account record is changed first, so a task already running stops reading what was just excluded.
    const box = loaded.current.get(mailboxKey(id))
    const open = remote.current.get(id)
    if (box) Object.assign(box.provider.account, next)
    if (open) { Object.assign(open.provider.account, next); Object.assign(open.rec, next) }
    if (id.startsWith('local:')) await saveMailPrivacy(settings, id, next)
    else {
      const updated = await accountStore()?.update(id, next)
      if (updated) setSaved((all) => all.map((a) => (a.id === id ? updated : a)))
    }
    await reload(id)
  }

  const changeWindow = async (id: string, next: ReviewWindow): Promise<void> => {
    showAccount(id, { reviewWindow: next })
    await saveReviewWindow(settings, id, next)
    await reload(id)
  }

  const changePermissions = async (next: MailPermissions): Promise<void> => {
    permissionsRef.current = next // takes effect at the next call
    setMailPermissions(next)
    await saveMailPermissions(settings, next)
  }

  const backToSample = async (): Promise<void> => {
    generation.current++
    setMailbox(await createSampleMailbox())
    setMailboxVersion((v) => v + 1)
  }

  /** Sign out (or stop using a local account) and forget what was stored for it. */
  const disconnect = async (accountId: string): Promise<DisconnectResult> => {
    const key = mailboxKey(accountId)
    const local = accountId.startsWith('local:')
    const result = await disconnectAccount(dataDeps(), { id: accountId, provider: local ? 'apple_mail' : 'imap' })
    if (local) await saveLocalAccounts(settings, (await loadLocalAccounts(settings)).filter((a) => a.id !== key))
    remote.current.delete(key); loaded.current.delete(key)
    setSaved((a) => a.filter((x) => x.id !== accountId))
    setSettingsAccounts((a) => a.filter((x) => x.id !== accountId))
    const ids = chosen?.ids.filter((x) => x !== key) ?? []
    if (chosen?.ids.includes(key)) {
      const wasActive = chosen.active === key
      const active = wasActive ? ids[0] : chosen.active
      setChosen(active ? { ids, labels: chosen.labels, active } : undefined)
      if (wasActive) {
        await backToSample()
        if (ids[0]) await openAccount(ids[0])
      }
    }
    return result
  }

  const deleteAll = async (): Promise<void> => {
    const records = (await accountStore()?.list()) ?? []
    const local = await loadLocalAccounts(settings)
    await deleteAllMailData(dataDeps(), [...records.map((r) => ({ id: r.id, provider: 'imap' })), ...local.map((a) => ({ id: localAccountId(a.id), provider: 'apple_mail' }))])
    await removeLocalAccountList(settings)
    permissionsRef.current = DEFAULT_MAIL_PERMISSIONS
    setMailPermissions(DEFAULT_MAIL_PERMISSIONS)
    remote.current.clear(); loaded.current.clear()
    setSaved([]); setSettingsAccounts([]); setChosen(undefined); setActivity([])
    await backToSample()
  }

  // The provider reads its switches from this very record object on every call, so it is changed in place: a switch takes effect at once.
  const setPermissions = async (rec: AccountRecord, next: AccountPermissions): Promise<void> => {
    if (!remoteKitState) return
    const saved = await new AccountStore(remoteKitState.settings).update(rec.id, { permissions: next })
    Object.assign(rec.permissions, saved.permissions)
    setSwitchVersion((v) => v + 1)
  }

  const chooseAccounts = async (ids: string[], labels: Record<string, string>): Promise<void> => {
    monitorLog('use_accounts', { accounts: ids.length })
    loaded.current.clear()
    const known = (await loadLocalAccounts(settings)).filter((a) => !ids.includes(a.id))
    await saveLocalAccounts(settings, [...known, ...ids.map((id) => ({ id, label: labels[id] ?? id.slice(0, 8) }))])
    setChosen({ ids, labels, active: ids[0]! })
    await openAccount(ids[0]!)
  }

  const appSwitch = appSwitchHandler('email', { desktop: (target) => (target === 'chat' ? onClose() : onSwitch?.(target)), desktopApp: true })

  if (error) return <div className="write-host"><div className="write-host__bar"><button type="button" onClick={onClose}>← Back to chat</button></div><p role="alert">Email could not start: {error}</p></div>
  if (!mailbox) return <div className="write-host"><div className="write-host__bar"><button type="button" onClick={onClose}>← Back to chat</button></div><p>Opening Email…</p></div>
  if (setup && connect === 'chooser') {
    return (
      <div className="write-host write local-setup-page">
        <ConnectChooser saved={saved} appleMailAvailable={kit !== undefined} onPick={(r: ConnectRoute) => { monitorLog('route_picked', { route: r }); setNotice(undefined); setConnect(r === 'imap' ? 'imap' : 'none') }} onOpenSaved={(id) => void openSaved(id)} onCancel={() => { setSetup(false); setConnect('none') }} />
        {busy && <p role="status">Reading your mail…</p>}
        {notice && <p role="alert">{notice}</p>}
      </div>
    )
  }
  if (setup && connect === 'imap') {
    return <div className="write-host write local-setup-page"><ImapSignInForm onSubmit={signInWithImap} onCancel={() => setConnect('chooser')} {...(kit?.listImapSuggestions ? { loadSuggestions: kit.listImapSuggestions } : {})} /></div>
  }
  if (setup && kit) {
    return (
      <div className="write-host write local-setup-page">
        <LocalMailSetup
          source={kit.source} {...(kit.listAccountNames ? { listAccountNames: kit.listAccountNames } : {})} {...(kit.openFullDiskAccessSettings ? { openFullDiskAccessSettings: kit.openFullDiskAccessSettings } : {})} {...(kit.appName ? { appName: kit.appName } : {})} {...(kit.revealApp ? { revealApp: kit.revealApp } : {})} {...(kit.restartApp ? { restartApp: kit.restartApp } : {})}
          onUse={(ids, labels) => void chooseAccounts(ids, labels)}
          onSignIn={() => { if (remoteKitState) setConnect('chooser'); else { setSetup(false); setNotice('Signing in to an account is not available in the desktop app yet. Reading the mail Apple Mail already has works without it.') } }}
          onCancel={() => setSetup(false)}
        />
        {busy && <p role="status">Reading your mail…</p>}
        {notice && <p role="alert">{notice}</p>}
      </div>
    )
  }
  const signedIn = chosen ? remote.current.get(chosen.active)?.rec : undefined
  const spendNotice = (): string | undefined => {
    try { meter.current?.assertWithinCap(permissionsRef.current.spendCapUsd) } catch (e) { return e instanceof Error ? e.message : String(e) }
    return undefined
  }
  return (
    <div className="write-host">
      {notice && <p role="status" className="write-host__notice">{notice}</p>}
      <div className="write-host__bar">
        <button type="button" aria-expanded={showSettings} onClick={toggleSettings}>Email settings</button>
      </div>
      {showSettings && (
        <div className="email-settings-panel">
          <MailSettings
            accounts={settingsAccounts} permissions={permissions} offerFactsCheck {...(meter.current ? { spentUsd: meter.current.spentUsd() } : {})}
            onPrivacy={(id, next) => void changePrivacy(id, next).catch(saveFailed)}
            onPermissions={(next) => void changePermissions(next).catch(saveFailed)}
            onReviewWindow={(id, next) => void changeWindow(id, next).catch(saveFailed)}
            onDisconnect={disconnect}
            onDeleteAll={deleteAll}
          />
          {signedIn && <AccountSwitches key={signedIn.id} address={signedIn.address} permissions={signedIn.permissions} onChange={(next) => setPermissions(signedIn, next)} />}
        </div>
      )}
      {chosen && chosen.ids.length > 1 && (
        <div className="write-host__bar write-host__accounts">
          <label>Account{' '}
            <select aria-label="Mail account" value={chosen.active} disabled={busy} onChange={(e) => void openAccount(e.target.value)}>
              {chosen.ids.map((id) => <option key={id} value={id}>{chosen.labels[id] ?? id.slice(0, 8)}</option>)}
            </select>
          </label>
          {busy && <span role="status"> Reading this account…</span>}
        </div>
      )}
      <SampleMailboxView key={mailboxVersion} sample={mailbox} spendNotice={spendNotice} onConnect={() => void openSetup()} appSwitch={appSwitch} activity={activity} />
    </div>
  )
}
