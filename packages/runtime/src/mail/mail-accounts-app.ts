// Connecting accounts and the Email settings behind the shared app-to-screen interface (like mail-app.ts for the mailbox itself): one list of
// action names and inputs for the connect screens and the settings screen. The app holds what is kept about accounts (the account list, privacy,
// review windows, permissions) and does the sign-in, sign-out and "delete everything" orchestration; a surface supplies only the platform
// plumbing (the settings store, the sign-in platform, the spend meter) and draws the results. A sign-in never puts the password in a result, an event
// or a message. No `node:*` and no DOM imports.
import { z } from 'zod'
import { createAppSession, type ActionSpec, type AppSession } from '../parts/app'
import { AccountStore, type AccountRecord } from './mail-accounts'
import { loadLocalAccounts, loadLocalPrivacy, localAccountId, removeLocalAccountList, saveLocalAccounts, windowFor } from './mail-account-settings'
import { InMemoryEmailCache } from './mail-cache'
import { ImapSignInError, reopenImapAccount, removeImapAccount, signInImap, type ImapPlatform } from './mail-imap-sign-in'
import { MailPermissionsSchema, deleteAllMailData, disconnectAccount, loadMailPermissions, saveMailPermissions, type DisconnectResult, type MailDataDeps, type MailPermissions, type RemovableSettings } from './mail-data'
import type { EmailProvider } from './provider'
import type { AccountPermissions } from './guarded-provider'
import { MailPrivacySchema, saveMailPrivacy, type MailPrivacy } from './privacy'
import { InMemorySecretStore } from './secret-store'
import { ReviewWindowSchema, saveReviewWindow } from './mail-review-window'

/** One account as the settings screen lists it. */
export interface MailSettingsAccount { id: string; address: string; provider: 'imap' | 'apple_mail'; privacy: MailPrivacy; reviewWindow: z.output<typeof ReviewWindowSchema> }

const nothing = z.object({})
const accountPermissions = z.object({ move: z.boolean(), send: z.boolean(), delete: z.boolean() })
const imapInput = z.object({
  preset: z.string().optional(), address: z.string(), user: z.string().optional(), imapHost: z.string().optional(), smtpHost: z.string().optional(), password: z.string(),
  windowDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).optional(), permissions: accountPermissions.partial().optional(),
})

/** Every connect and settings action's input, by name. */
export const ACCOUNT_ACTION_INPUTS = {
  /** The saved sign-in accounts and the settings view of every account (signed in and local). */
  accounts: nothing,
  signInImap: imapInput,
  reopenImap: z.object({ id: z.string() }),
  /** Remember the accounts chosen from this computer's mail program. */
  useLocalAccounts: z.object({ ids: z.array(z.string()), labels: z.record(z.string(), z.string()) }),
  /** What opening one mailbox needs: its privacy (a local account's only) and how far back to read. */
  mailboxSettings: z.object({ accountId: z.string(), local: z.boolean(), windowDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).optional() }),
  permissions: nothing,
  setPermissions: z.object({ permissions: MailPermissionsSchema }),
  setPrivacy: z.object({ id: z.string(), privacy: MailPrivacySchema }),
  setWindow: z.object({ id: z.string(), window: ReviewWindowSchema }),
  setSwitches: z.object({ id: z.string(), permissions: accountPermissions }),
  disconnect: z.object({ id: z.string() }),
  deleteAll: nothing,
}

export type AccountActionName = keyof typeof ACCOUNT_ACTION_INPUTS
type Input<K extends AccountActionName> = z.output<(typeof ACCOUNT_ACTION_INPUTS)[K]>

function action<K extends AccountActionName, R>(name: K, run: (input: Input<K>) => Promise<R>): ActionSpec<Input<K>, R> {
  return { input: ACCOUNT_ACTION_INPUTS[name] as unknown as ActionSpec<Input<K>, R>['input'], stop: 'none', takesMessages: false, run }
}

/** What the surface gives: where things are kept, and the pieces that only a surface has. */
export interface MailAccountsDeps {
  settings: RemovableSettings
  /** How an IMAP account is reached and its password kept (the desktop: Rust and the keychain). Absent where signing in is not available. Read at each call, so it may arrive later. */
  platform: () => ImapPlatform | undefined
  /** The spend meter, if one is running: reset by "delete everything". */
  spend?: () => { reset(): void } | undefined
  /** Called before a changed privacy setting is saved, so a mailbox already open stops reading what was just excluded at once. */
  onPrivacy?: (id: string, privacy: MailPrivacy) => void
}

export type SignInResult = { ok: true; record: AccountRecord } | { ok: false; code: ImapSignInError['code'] | 'unknown'; message: string }

/**
 * The switches the live providers read, one object per account. A provider built by a sign-in or a reopen reads its record's `permissions` on
 * every call, so every record of an account is pointed at the same object here: changing it reaches every provider of that account, also one an
 * open mailbox still holds after the account was reopened. What a result hands to the surface is a copy and changes nothing.
 */
function liveSwitches() {
  const held = new Map<string, AccountPermissions>()
  return {
    hold(record: AccountRecord): void {
      const now = held.get(record.id)
      if (now) record.permissions = Object.assign(now, record.permissions)
      else held.set(record.id, record.permissions)
    },
    /** Switches off at once what is off in `next`. Switching on waits until it is saved. */
    restrict(id: string, next: AccountPermissions): void {
      const now = held.get(id)
      if (now) for (const k of ['move', 'send', 'delete'] as const) if (!next[k]) now[k] = false
    },
    apply(id: string, saved: AccountPermissions): void {
      const now = held.get(id)
      if (now) Object.assign(now, saved)
    },
  }
}

function actions(d: MailAccountsDeps, providers: Map<string, EmailProvider>, switches: ReturnType<typeof liveSwitches>) {
  const store = (): AccountStore | undefined => (d.platform() ? new AccountStore(d.settings) : undefined)
  const isLocal = (id: string): boolean => id.startsWith('local:')
  /** What the shared data controls need. A signed-in account's "token" is its password, which only Rust holds. */
  const dataDeps = (): MailDataDeps => ({
    cache: new InMemoryEmailCache(), // mail is only held in memory: dropping the loaded mailbox is what removes it
    secrets: Object.assign(new InMemorySecretStore(), {
      delete: async (id: string) => {
        const platform = d.platform()
        const s = store()
        if (platform && s && (await s.get(id))) await removeImapAccount({ platform, store: s }, id)
        providers.delete(id)
      },
    }),
    settings: d.settings,
    ...(d.spend?.() ? { spend: d.spend()! } : {}),
  })
  return {
    accounts: action('accounts', async () => {
      const saved = (await store()?.list()) ?? []
      const signed = await Promise.all(saved.map(async (r): Promise<MailSettingsAccount> => ({
        id: r.id, address: r.address, provider: 'imap', reviewWindow: await windowFor(d.settings, r.id, r.windowDays),
        privacy: { aieliaMayRead: r.aieliaMayRead, excludedFolders: r.excludedFolders, excludedSenders: r.excludedSenders },
      })))
      const local = await Promise.all((await loadLocalAccounts(d.settings)).map(async (a): Promise<MailSettingsAccount> => ({
        id: localAccountId(a.id), address: a.label, provider: 'apple_mail', reviewWindow: await windowFor(d.settings, localAccountId(a.id)), privacy: await loadLocalPrivacy(d.settings, a.id),
      })))
      return { saved, accounts: [...signed, ...local] }
    }),
    signInImap: action('signInImap', async (input): Promise<SignInResult> => {
      const platform = d.platform()
      if (!platform) return { ok: false, code: 'server_error', message: 'Signing in is not available here.' }
      try {
        const { record, provider } = await signInImap({ platform, store: new AccountStore(d.settings) }, input)
        switches.hold(record)
        providers.set(record.id, provider)
        return { ok: true, record }
      } catch (e) {
        return { ok: false, code: e instanceof ImapSignInError ? e.code : 'unknown', message: e instanceof Error ? e.message : String(e) }
      }
    }),
    reopenImap: action('reopenImap', async ({ id }) => {
      const platform = d.platform()
      const record = await store()?.get(id)
      if (!platform || !record) throw new Error('That account is not saved here.')
      const provider = await reopenImapAccount(platform, record)
      switches.hold(record)
      providers.set(id, provider)
      return { record }
    }),
    useLocalAccounts: action('useLocalAccounts', async ({ ids, labels }) => {
      const known = (await loadLocalAccounts(d.settings)).filter((a) => !ids.includes(a.id))
      await saveLocalAccounts(d.settings, [...known, ...ids.map((id) => ({ id, label: labels[id] ?? id.slice(0, 8) }))])
    }),
    mailboxSettings: action('mailboxSettings', async ({ accountId, local, windowDays }) => local
      ? { privacy: await loadLocalPrivacy(d.settings, accountId) as MailPrivacy | null, window: await windowFor(d.settings, localAccountId(accountId)) }
      : { privacy: null as MailPrivacy | null, window: await windowFor(d.settings, accountId, windowDays) }),
    permissions: action('permissions', async (): Promise<MailPermissions> => loadMailPermissions(d.settings)),
    setPermissions: action('setPermissions', ({ permissions }) => saveMailPermissions(d.settings, permissions)),
    setPrivacy: action('setPrivacy', async ({ id, privacy }) => {
      d.onPrivacy?.(id, privacy)
      if (isLocal(id)) { await saveMailPrivacy(d.settings, id, privacy); return { record: null as AccountRecord | null } }
      return { record: (await store()?.update(id, privacy)) ?? null }
    }),
    setWindow: action('setWindow', ({ id, window }) => saveReviewWindow(d.settings, id, window)),
    setSwitches: action('setSwitches', async ({ id, permissions }) => {
      const s = store()
      if (!s) throw new Error('Signing in is not available here.')
      switches.restrict(id, permissions)
      const record = await s.update(id, { permissions })
      switches.apply(id, record.permissions)
      return { record }
    }),
    disconnect: action('disconnect', async ({ id }): Promise<DisconnectResult> => {
      const local = isLocal(id)
      const result = await disconnectAccount(dataDeps(), { id, provider: local ? 'apple_mail' : 'imap' })
      if (local) await saveLocalAccounts(d.settings, (await loadLocalAccounts(d.settings)).filter((a) => a.id !== id.slice('local:'.length)))
      return result
    }),
    deleteAll: action('deleteAll', async () => {
      const records = (await store()?.list()) ?? []
      const local = await loadLocalAccounts(d.settings)
      await deleteAllMailData(dataDeps(), [...records.map((r) => ({ id: r.id, provider: 'imap' })), ...local.map((a) => ({ id: localAccountId(a.id), provider: 'apple_mail' }))])
      await removeLocalAccountList(d.settings)
      providers.clear()
    }),
  }
}

export type MailAccountsActions = ReturnType<typeof actions>
export type MailAccountsApp = AppSession<MailAccountsActions>

/**
 * The connect and settings app. `providerOf` gives the live provider a sign-in or a reopen just built: a provider is not data, so it never goes
 * through a result; the surface opens the mailbox with it.
 */
export function createMailAccountsApp(deps: MailAccountsDeps): { app: MailAccountsApp; providerOf(id: string): EmailProvider | undefined; restrictSwitches(id: string, next: AccountPermissions): void } {
  const providers = new Map<string, EmailProvider>()
  const switches = liveSwitches()
  return { app: createAppSession({ name: 'email-accounts', actions: actions(deps, providers, switches) }), providerOf: (id) => providers.get(id), restrictSwitches: switches.restrict }
}
