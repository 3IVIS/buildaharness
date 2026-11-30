import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

/** The account list is not secret (no password or token is ever in a record), so it lives in this app's own storage. */
const localStorageSettings = (): AccountSettings => ({
  getSetting: async (k) => { try { const v = localStorage.getItem(`aielia-email.${k}`); return v ? JSON.parse(v) : undefined } catch { return undefined } },
  setSetting: async (k, v) => { try { localStorage.setItem(`aielia-email.${k}`, JSON.stringify(v)) } catch { /* the list is not kept; the account still works for this session */ } },
})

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
  /** Settings → Email → the catch-up trial. Accounts are read once per opening of this screen, so a change shows the next time Email is opened. */
  const trial = useMemo(() => (config.mailCatchUpFlow ? { catchUpFlow: true } : {}), [config.mailCatchUpFlow])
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
  const [showSwitches, setShowSwitches] = useState(false)
  const [, setSwitchVersion] = useState(0)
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
      .then((p) => { if (live) setLlm(p.llm); return createSampleMailbox(trial) })
      .then((s) => { if (live) setMailbox(s) }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [config, trial])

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
        box = await createLocalMailbox({ source: kit.source, accountIds: [id], ...trial, ...(kit.actions ? { actions: kit.actions } : {}), ...(llm ? { llm } : {}), onEvent: (e) => { setActivity((a) => [...a.slice(-300), e]); monitorLog('workbench', briefly(e)) } })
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
    setBusy(true)
    setNotice(undefined)
    monitorLog('open_account', { account: rec.id.slice(0, 8), route: rec.route, model: llm ? 'connected' : 'none' })
    try {
      let box = loaded.current.get(rec.id)
      if (!box) {
        setActivity([])
        box = await createRemoteMailbox({ provider, ...trial, label: rec.displayName, windowDays: rec.windowDays, canMove: () => rec.permissions.move, ...(llm ? { llm } : {}), onEvent: (e) => { setActivity((a) => [...a.slice(-300), e]); monitorLog('workbench', briefly(e)) } })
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

  /** Sign out and forget. */
  const forgetAccount = async (id: string): Promise<void> => {
    if (!remoteKitState) return
    await removeImapAccount({ invoke: remoteKitState.invoke, store: new AccountStore(remoteKitState.settings) }, id)
    remote.current.delete(id); loaded.current.delete(id); setSaved((a) => a.filter((x) => x.id !== id))
  }
  const disconnect = async (id: string): Promise<void> => {
    await forgetAccount(id)
    setShowSwitches(false)
    const ids = chosen?.ids.filter((x) => x !== id) ?? []
    setChosen(ids.length && chosen ? { ids, labels: chosen.labels, active: ids[0]! } : undefined)
    setMailbox(await createSampleMailbox(trial))
    setNotice('Disconnected. The password and the account are gone from this computer.')
    if (ids[0] && remote.current.has(ids[0])) await openAccount(ids[0])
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
  return (
    <div className="write-host">
      {notice && <p role="status" className="write-host__notice">{notice}</p>}
      {signedIn && (
        <div className="write-host__bar">
          <button type="button" aria-expanded={showSwitches} onClick={() => setShowSwitches((v) => !v)}>Account settings</button>
          {showSwitches && <AccountSwitches key={signedIn.id} address={signedIn.address} permissions={signedIn.permissions} onChange={(next) => setPermissions(signedIn, next)} onDisconnect={() => disconnect(signedIn.id)} />}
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
      <SampleMailboxView sample={mailbox} onConnect={() => void openSetup()} appSwitch={appSwitch} activity={activity} />
    </div>
  )
}
