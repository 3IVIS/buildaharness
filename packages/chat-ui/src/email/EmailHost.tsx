import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_MAIL_PERMISSIONS, createEmailAccountsApp, localAccountId, createMailSpendMeter, createMailJobRecorder, forgetMailActivity, loadMailActivity, resultOf, reviewWindowLabel, withMailSpendCap,
  type DisconnectResult, type MailPermissions, type MailPrivacy, type RemovableSettings, type ReviewWindow, type SpendMeter,
} from '@buildaharness/aielia'
import {
  AppleMailActions, ImapSignInError, tauriLocalMailSource, tauriScriptRunner,
  suggestImapSettings, type AccountPermissions, type AccountRecord, type AccountSettings, type ImapSuggestion, type AssistantConfig, type EmailProvider, type ImapSignInInput, type LocalMailActions, type LocalMailSource, type MailInvoke,
  suggestedModels,
} from '@buildaharness/aielia'
import { appSwitchHandler, type AppId } from '../app-switch'
import { useServerModels } from '../server-models'
import { LOCAL_SERVER_DEFAULT_URL } from '@buildaharness/runtime'
import { desktopEmailPlatform, type Invoke } from './desktop-platform'
import type { ILLMClient } from '@buildaharness/runtime'
import type { WorkbenchEvent } from '@buildaharness/aielia'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { createLocalMailbox } from './local-mode'
import { createRemoteMailbox } from './remote-mode'
import { MailSettings, type SettingsAccount } from './MailSettings'
import { localStorageSettings } from './email-settings-store'
import { AccountSwitches } from './AccountSwitches'
import { ConnectChooser, type ConnectRoute } from './ConnectChooser'
import './email.css'
import { ImapSignInForm } from './ImapSignInForm'
import { LocalMailSetup } from './LocalMailSetup'
import { monitorLog, startEmailMonitor } from './monitor'
import { SampleMailboxView } from './SampleMailboxView'
import { SettingsSheet } from './SettingsSheet'
import { forgetKept, privacyChanged, useKept } from './kept'
import { MailIcon } from './mail-ui'
import '../shared-ui/styles/index.css'
import { forgetScreen } from '../shared-ui/forget-screen'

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

/** What the screen itself keeps about an account (To do corrections, the follow-up wait, allowed and blocked senders); without an id, about all of them. */
function forgetOnScreen(accountId?: string): void {
  const kept = ['aielia-email-todo:', 'aielia-email-followup:', 'aielia-email-senders:']
  try {
    for (const k of Object.keys(localStorage)) if (kept.some((p) => k.startsWith(p) && (accountId === undefined || k === `${p}${accountId}`))) localStorage.removeItem(k)
  } catch { /* no storage: nothing was kept */ }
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
export default function EmailHost({ config, onClose, onSwitch, onModel, localKit, remoteKit }: { config: AssistantConfig; onClose: () => void; onSwitch?: (target: AppId) => void; /** Saves the model picked in the chat (the app's one setting, shared with Chat). Absent: no picker. */ onModel?: (model: string) => void; localKit?: LocalMailKit; remoteKit?: RemoteMailKit }): React.JSX.Element {
  const [mailbox, setMailbox] = useState<SampleMailbox | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [kit, setKit] = useState<LocalMailKit | undefined>()
  const [setup, setSetup] = useState(false)
  const [connect, setConnect] = useState<'none' | 'chooser' | 'imap'>('none')
  const [remoteKitState, setRemoteKitState] = useState<RemoteMailKit | undefined>(remoteKit)
  const remoteRef = useRef<RemoteMailKit | undefined>(remoteKit)
  const setRemoteKit = (k: RemoteMailKit | undefined): void => { remoteRef.current = k; setRemoteKitState(k) }
  const [saved, setSaved] = useState<AccountRecord[]>([])
  const remote = useRef(new Map<string, { rec: AccountRecord; provider: EmailProvider }>())
  const loaded = useRef(new Map<string, SampleMailbox>())
  // Kept outside the screen: a setting that could not be saved is still said after another app was opened and Email again.
  const [notice, setNotice] = useKept<string | undefined>('host', 'notice', () => undefined)
  /** What the host is doing in the background, shown beside the settings button so it stays visible when the settings panel is closed. */
  const [working, setWorking] = useState<string | undefined>()
  const workingToken = useRef(0)
  const [busy, setBusy] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [, setSwitchVersion] = useState(0)
  // Everything the user sets on the Email screen is kept here (a test passes its own through `remoteKit`).
  const [settings] = useState<RemovableSettings>(() => remoteKit?.settings ?? localStorageSettings())
  const [strictSettings] = useState<RemovableSettings>(() => remoteKit?.settings ?? localStorageSettings({ strict: true }))
  const meter = useRef<SpendMeter>()
  const permissionsRef = useRef<MailPermissions>(DEFAULT_MAIL_PERMISSIONS)
  // Every model job of an open mailbox is recorded here: kind, outcome, time and cost, never anything from the mail.
  const [activityTick, setActivityTick] = useState(0)
  const [record] = useState(() => createMailJobRecorder({ store: settings, spend: () => meter.current?.snapshot() ?? { usd: 0, calls: 0 }, onRecorded: () => setActivityTick((t) => t + 1) }))
  const activity = useMemo(() => ({ read: () => loadMailActivity(settings) }), [settings])
  const [permissions, setMailPermissions] = useState<MailPermissions>(DEFAULT_MAIL_PERMISSIONS)
  const [settingsAccounts, setSettingsAccounts] = useState<SettingsAccount[]>([])
  const [mailboxVersion, setMailboxVersion] = useState(0)
  // Only the newest mailbox being read may be shown: a setting changed while one is loading supersedes it.
  const generation = useRef(0)
  const factsCheck = useCallback(() => permissionsRef.current.checkDraftFacts !== false, [])
  const [llm, setLlm] = useState<ILLMClient | undefined>()
  // The client everything holds is one that always calls the current one, so another model can be picked without reading the mailbox again.
  const currentLlm = useRef<ILLMClient>()
  const [switching] = useState<ILLMClient>(() => new Proxy({} as ILLMClient, {
    get: (_t, key) => { const now = currentLlm.current as unknown as Record<PropertyKey, unknown> | undefined; const v = now?.[key]; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(now) : v },
  }))
  const opened = useRef(false)
  const localModels = useServerModels(config.llmBackend === 'local' ? config.localUrl ?? LOCAL_SERVER_DEFAULT_URL : undefined)
  // What is kept about accounts, the sign-in and the settings changes all run through the shared connect and settings app (aielia email/accounts-app).
  const accounts = useMemo(() => createEmailAccountsApp({
    settings: strictSettings, invoke: () => remoteRef.current?.invoke, spend: () => meter.current,
    // A mailbox already open stops reading what was just excluded, before the change is saved.
    onPrivacy: (id, next) => {
      const box = loaded.current.get(id.startsWith('local:') ? id.slice('local:'.length) : id)
      const open = remote.current.get(id)
      if (box) Object.assign(box.provider.account, next)
      if (open) { Object.assign(open.provider.account, next); Object.assign(open.rec, next) }
    },
  }), [strictSettings])
  const run = useCallback(<K extends Parameters<typeof accounts.app.start>[0]>(name: K, input?: unknown) => resultOf(accounts.app.start(name, input)), [accounts])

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
        const saved = await run('permissions')
        if (live) {
          meter.current = m
          permissionsRef.current = saved
          setMailPermissions(saved)
          // Every model call of the Email screen goes through this one capped client: counted by type, and none starts past the cap.
          currentLlm.current = p.llm ? withMailSpendCap(p.llm, m, () => permissionsRef.current.spendCapUsd) : undefined
          setLlm(p.llm ? switching : undefined)
        }
        // A changed setting (another model) keeps the mailbox that is open.
        return opened.current ? undefined : createSampleMailbox()
      })
      .then((s) => { if (live && s) { opened.current = true; setMailbox(s) } }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [config, settings, run, switching])

  const openSetup = useCallback(async () => {
    setNotice(undefined)
    try {
      const rk = remoteKitState ?? (await tauriRemoteKit())
      if (rk) {
        setRemoteKit(rk)
        setSaved((await run('accounts')).saved)
        setKit(localKit ?? (await tauriLocalKit().catch(() => undefined)))
        setConnect('chooser'); setSetup(true)
        return
      }
      setKit(localKit ?? (await tauriLocalKit())); setSetup(true)
    } catch (e) { setNotice(`Reading the mail on this computer is not available: ${e instanceof Error ? e.message : String(e)}`) }
  }, [localKit, remoteKitState, run, setNotice])

  const [chosen, setChosen] = useState<{ ids: string[]; labels: Record<string, string>; active: string } | undefined>()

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
        const { privacy, window: windowDays } = await run('mailboxSettings', { accountId: id, local: true })
        box = await createLocalMailbox({ source: kit.source, accountIds: [id], privacy: privacy!, windowDays, factsCheck, record, ...(kit.actions ? { actions: kit.actions } : {}), ...(llm ? { llm } : {}), onEvent: (e) => monitorLog('workbench', briefly(e)) })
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
  const openRemote = async (rec: AccountRecord, provider: EmailProvider, failed?: (why: string) => string): Promise<boolean> => {
    const gen = ++generation.current
    setBusy(true)
    setNotice(undefined)
    monitorLog('open_account', { account: rec.id.slice(0, 8), route: rec.route, model: llm ? 'connected' : 'none' })
    try {
      let box = loaded.current.get(rec.id)
      if (!box) {
        box = await createRemoteMailbox({ provider, label: rec.displayName, windowDays: (await run('mailboxSettings', { accountId: rec.id, local: false, windowDays: rec.windowDays })).window, factsCheck, record, canMove: () => (remote.current.get(rec.id)?.rec ?? rec).permissions.move, canSend: () => (remote.current.get(rec.id)?.rec ?? rec).permissions.send, ...(llm ? { llm } : {}), onEvent: (e) => monitorLog('workbench', briefly(e)) })
        if (gen !== generation.current) return false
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
      return true
    } catch (e) {
      monitorLog('use_accounts_failed', { error: e instanceof Error ? e.message : String(e) })
      const why = e instanceof Error ? e.message : String(e)
      setNotice(failed ? failed(why) : `Aielia could not read that mail: ${why}`)
      return false
    } finally { setBusy(false) }
  }

  const signInWithImap = async (input: ImapSignInInput): Promise<void> => {
    if (!remoteKitState) throw new ImapSignInError('server_error', 'Signing in is not available here.')
    const r = await run('signInImap', input)
    if (!r.ok) throw new ImapSignInError(r.code === 'unknown' ? 'server_error' : r.code, r.message)
    setSaved((a) => [...a, r.record])
    // Signed in and saved, but the first read failed: signing in again would be refused as a duplicate, so go to the list that opens it.
    const read = await openRemote(r.record, accounts.providerOf(r.record.id)!, (why) => `You are signed in and ${r.record.address} is saved, but its mail could not be read: ${why} Choose it under “Your accounts” to try again.`)
    if (!read) setConnect('chooser')
  }

  const openSaved = async (id: string): Promise<void> => {
    const rec = saved.find((a) => a.id === id)
    if (!rec || !remoteKitState) return
    setBusy(true)
    // The record as it is stored now: the one in the list may be older than a switch set since.
    try { const { record } = await run('reopenImap', { id }); await openRemote(record, accounts.providerOf(id)!) }
    catch (e) { setNotice(`Could not open ${rec.displayName}: ${e instanceof Error ? e.message : String(e)}`); setBusy(false) }
  }

  // ---- the settings screen ------------------------------------------------------------------------------------------

  const refreshSettings = async (): Promise<void> => {
    const kitNow = remoteKitState ?? (await tauriRemoteKit())
    if (kitNow && !remoteKitState) setRemoteKit(kitNow)
    const view = await run('accounts')
    setSaved(view.saved)
    setSettingsAccounts(view.accounts)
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
    // The open provider's own account record is changed first (the app's `onPrivacy` above), so a task already running stops reading what was just excluded.
    const boxId = loaded.current.get(mailboxKey(id))?.provider.account.id
    const { record: updated } = await run('setPrivacy', { id, privacy: next })
    for (const b of new Set([id, mailboxKey(id), boxId])) if (b) privacyChanged(`box:${b}`)
    if (updated) setSaved((all) => all.map((a) => (a.id === id ? updated : a)))
    await reload(id)
  }

  /** The button offered where the AI is refused: the same switch as "may read" in Email settings, for the account on screen. */
  const allowReading = async (): Promise<void> => {
    if (!chosen) return
    const id = remote.current.has(chosen.active) ? chosen.active : localAccountId(chosen.active)
    const privacy = (await run('accounts')).accounts.find((a) => a.id === id)?.privacy
    if (privacy) await changePrivacy(id, { ...privacy, aieliaMayRead: true })
  }

  const changeWindow = async (id: string, next: ReviewWindow): Promise<void> => {
    const token = ++workingToken.current
    const say = (text: string | undefined): void => { if (workingToken.current === token) setWorking(text) }
    const name = settingsAccounts.find((a) => a.id === id)?.address ?? 'this account'
    showAccount(id, { reviewWindow: next, windowStatus: 'Saving…' })
    say(`Saving the review window for ${name}…`)
    await run('setWindow', { id, window: next })
    const key = mailboxKey(id)
    const open = chosen?.active === key
    if (open) { showAccount(id, { windowStatus: 'Loading mail…' }); say(`Loading mail for ${name}…`) }
    await reload(id)
    // A reload that failed leaves the mailbox out of the kept set and says why in the notice; only a loaded one is reported as done.
    const ok = !open || loaded.current.has(key)
    showAccount(id, { windowStatus: ok ? (open ? 'Done.' : 'Saved. Used the next time this account is opened.') : 'Could not load. See the message above.' })
    say(ok ? (open ? `Done: ${name} now covers ${reviewWindowLabel(next).toLowerCase()}.` : `Saved for ${name}. Used the next time it is opened.`) : `Could not load mail for ${name}.`)
    setTimeout(() => { showAccount(id, { windowStatus: undefined }); say(undefined) }, 6000)
  }


  const changePermissions = async (next: MailPermissions): Promise<void> => {
    permissionsRef.current = next // takes effect at the next call
    setMailPermissions(next)
    await run('setPermissions', { permissions: next })
  }

  const backToSample = async (): Promise<void> => {
    generation.current++
    setMailbox(await createSampleMailbox())
    setMailboxVersion((v) => v + 1)
  }

  /** Sign out (or stop using a local account) and forget what was stored for it. */
  const disconnect = async (accountId: string): Promise<DisconnectResult> => {
    const key = mailboxKey(accountId)
    const boxId = loaded.current.get(key)?.provider.account.id
    const result = await run('disconnect', { id: accountId })
    remote.current.delete(key); loaded.current.delete(key)
    forgetOnScreen(accountId)
    for (const id of new Set([accountId, key, boxId])) if (id) forgetKept(`box:${id}`)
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
    forgetMailActivity(settings)
    await run('deleteAll')
    setActivityTick((t) => t + 1)
    forgetScreen('email')
    forgetOnScreen()
    forgetKept()
    permissionsRef.current = DEFAULT_MAIL_PERMISSIONS
    setMailPermissions(DEFAULT_MAIL_PERMISSIONS)
    remote.current.clear(); loaded.current.clear()
    setSaved([]); setSettingsAccounts([]); setChosen(undefined)
    await backToSample()
  }

  // The live provider and what the screen offers both follow the switches. One turned off stops at once, before it is saved (and stays off if
  // saving fails); one turned on counts only once it is saved.
  const setPermissions = async (rec: AccountRecord, next: AccountPermissions): Promise<void> => {
    if (!remoteKitState) return
    accounts.restrictSwitches(rec.id, next)
    for (const k of ['move', 'send', 'delete'] as const) if (!next[k]) rec.permissions[k] = false
    setSwitchVersion((v) => v + 1)
    const { record: saved } = await run('setSwitches', { id: rec.id, permissions: next })
    Object.assign(rec.permissions, saved.permissions)
    setSaved((all) => all.map((a) => (a.id === rec.id ? saved : a)))
    setSwitchVersion((v) => v + 1)
  }

  const chooseAccounts = async (ids: string[], labels: Record<string, string>): Promise<void> => {
    monitorLog('use_accounts', { accounts: ids.length })
    loaded.current.clear()
    await run('useLocalAccounts', { ids, labels })
    setChosen({ ids, labels, active: ids[0]! })
    await openAccount(ids[0]!)
  }

  const appSwitch = appSwitchHandler('email', { desktop: (target) => (target === 'chat' ? onClose() : onSwitch?.(target)), desktopApp: true })

  if (error) return <div className="write-host email-host write local-setup-page"><div className="local-setup"><h2>Email could not start</h2><p role="alert">Email could not start: {error}</p><div className="local-setup__actions"><button type="button" onClick={onClose}>← Back to chat</button></div></div></div>
  if (!mailbox) return <div className="write-host email-host"><div className="write-host__bar"><button type="button" onClick={onClose}>← Back to chat</button></div><p>Opening Email…</p></div>
  if (setup && connect === 'chooser') {
    return (
      <div className="write-host email-host write local-setup-page">
        <ConnectChooser saved={saved} appleMailAvailable={kit !== undefined} onPick={(r: ConnectRoute) => { monitorLog('route_picked', { route: r }); setNotice(undefined); setConnect(r === 'imap' ? 'imap' : 'none') }} onOpenSaved={(id) => void openSaved(id)} onCancel={() => { setSetup(false); setConnect('none') }} />
        {busy && <p role="status">Reading your mail…</p>}
        {notice && <p role="alert">{notice}</p>}
      </div>
    )
  }
  if (setup && connect === 'imap') {
    return (
      <div className="write-host email-host write local-setup-page">
        <ImapSignInForm onSubmit={signInWithImap} onCancel={() => setConnect('chooser')} {...(kit?.listImapSuggestions ? { loadSuggestions: kit.listImapSuggestions } : {})} />
        {/* Signed in, and then the mail could not be read. */}
        {notice && <p role="alert">{notice}</p>}
      </div>
    )
  }
  if (setup && kit) {
    return (
      <div className="write-host email-host write local-setup-page">
        <LocalMailSetup
          source={kit.source} {...(kit.listAccountNames ? { listAccountNames: kit.listAccountNames } : {})} {...(kit.openFullDiskAccessSettings ? { openFullDiskAccessSettings: kit.openFullDiskAccessSettings } : {})} {...(kit.appName ? { appName: kit.appName } : {})} {...(kit.revealApp ? { revealApp: kit.revealApp } : {})} {...(kit.restartApp ? { restartApp: kit.restartApp } : {})}
          onUse={(ids, labels) => void chooseAccounts(ids, labels).catch((e: unknown) => setNotice(`Those accounts could not be used: ${e instanceof Error ? e.message : String(e)}`))}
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
  // The host's controls live in the page's header, after the search. What it is doing has a line of its own: beside them it squeezed the search.
  const headerControls = (
    <>
      {chosen && chosen.ids.length > 1 && (
        <select className="email-account" aria-label="Mail account" title="Mail account" value={chosen.active} disabled={busy} onChange={(e) => void openAccount(e.target.value)}>
          {chosen.ids.map((id) => <option key={id} value={id}>{chosen.labels[id] ?? id.slice(0, 8)}</option>)}
        </select>
      )}
      <button type="button" className="email__iconbtn" aria-label="Email settings" title="Email settings" aria-expanded={showSettings} onClick={toggleSettings}><MailIcon name="settings" /></button>
    </>
  )
  return (
    <div className="write-host email-host">
      {notice && <div role="status" className="write-host__notice"><span>{notice}</span><button type="button" className="email__iconbtn" aria-label="Dismiss" title="Dismiss" onClick={() => setNotice(undefined)}>×</button></div>}
      {chosen && chosen.ids.length > 1 && busy && <p role="status" className="write-host__working">Reading this account…</p>}
      {working && <p role="status" className="write-host__working">{working}</p>}
      {showSettings && (
        <SettingsSheet onClose={toggleSettings}>
          <MailSettings
            accounts={settingsAccounts} permissions={permissions} offerFactsCheck {...(meter.current ? { spentUsd: meter.current.spentUsd() } : {})}
            onPrivacy={(id, next) => void changePrivacy(id, next).catch(saveFailed)}
            onPermissions={(next) => void changePermissions(next).catch(saveFailed)}
            onReviewWindow={(id, next) => void changeWindow(id, next).catch((e: unknown) => { saveFailed(e); showAccount(id, { windowStatus: 'Could not save.' }); setWorking(undefined) })}
            onDisconnect={disconnect}
            onDeleteAll={deleteAll}
            activity={activity} activityTick={activityTick}
          />
          {signedIn && <AccountSwitches key={signedIn.id} address={signedIn.address} permissions={signedIn.permissions} onChange={(next) => setPermissions(signedIn, next)} />}
        </SettingsSheet>
      )}
      {/* One screen per account: nothing typed or chosen for one is shown for, or saved to, another. */}
      <SampleMailboxView headerExtra={headerControls} key={`${mailbox.provider.account.id}:${mailboxVersion}`} sample={mailbox} spendNotice={spendNotice} {...(meter.current ? { spend: meter.current } : {})} onConnect={() => void openSetup()} onAllowRead={() => void allowReading().catch(saveFailed)} appSwitch={appSwitch} {...(onModel && llm ? { model: { value: config.model ?? '', suggestions: config.llmBackend === 'local' ? localModels : suggestedModels(config.llmBackend), onChange: onModel } } : {})} />
    </div>
  )
}
