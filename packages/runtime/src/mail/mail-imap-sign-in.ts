import type { AccountRecord, AccountStore, ImapServerRecord } from './mail-accounts'
import { GuardedProvider, normalisePermissions, type AccountPermissions } from './guarded-provider'
import { ImapEmailProvider, type ImapTransport } from './providers/imap'
import type { MailAccountDetails } from './providers/apple-mail-actions'
import { IMAP_PRESETS, imapPreset } from './providers/imap-presets'
import { EmailProviderError, type EmailProvider } from './provider'
import { SignInNeededError } from './token-source'
import { messages } from '../i18n'

const english = {
  notAddress: 'That does not look like an email address.',
  enterPassword: 'Enter the app password.',
  unknownProvider: 'Unknown mail provider "{name}".',
  plainServer: 'Enter the server as a plain name, like imap.example.com (no http://, no port).',
  hintIcloud: 'For iCloud use an app-specific password made at account.apple.com, not your Apple ID password.',
  hintYahoo: 'For Yahoo make an app password in the account security settings.',
  hintFastmail: 'For Fastmail make an app password with IMAP access in Settings, Privacy and Security.',
  hintOther: 'Use an app password if the service offers one, and check that IMAP is switched on in the account settings.',
  signInRefused: 'The server did not accept the sign-in.',
  passwordRefused: 'The server refused the user name or password.',
  declinedQuestion: 'You declined the system question about this server, so nothing was connected.',
  serverNameRefused: 'This app would not connect to that server name.',
  unreachable: 'Could not reach the mail server. Check the server name and your connection.',
  unreadableAnswer: 'The mail server gave an answer Aielia could not read. Nothing was changed.',
  notImap: 'That account is not an IMAP account.',
  alreadyConnected: 'That account is already connected.',
  popAccount: 'This is a POP account. Aielia needs IMAP.',
  noServer: 'Mail does not show a mail server for this account (for example an Exchange account). Use the form with the server name instead.',
  noAddress: 'Mail does not show the email address for this account.',
  securePort: 'Mail connects to this server on port {port}. Aielia can only use the secure port 993.',
}
const t = messages('runtime.mail-sign-in', english)

/**
 * Connecting an IMAP account on the desktop app (route R1 and R2 of plans/aielia_email_sign_in_routes_plan.html). The page asks; Rust holds the
 * password. Order: check the input, register the two mail hosts with Rust, hand the app password to the keychain, log in and list the folders as the
 * test, and only then save the account record. Any failure after the password was stored removes it again, so a wrong try leaves nothing behind.
 * The password is never put in an error message, a log line or the record.
 */
export interface ImapSignInInput {
  /** A preset id (`fastmail`, `icloud`, ...) or undefined for a server typed by hand. */
  preset?: string
  address: string
  /** Defaults to the address. Some servers want a user name that is not the address. */
  user?: string
  /** Only for a typed server. */
  imapHost?: string
  smtpHost?: string
  password: string
  windowDays?: 7 | 30 | 90 | 365
  permissions?: Partial<AccountPermissions>
}

export class ImapSignInError extends Error {
  constructor(public readonly code: 'invalid_input' | 'wrong_password' | 'host_unreachable' | 'host_rejected' | 'server_error' | 'duplicate', message: string) {
    super(message)
    this.name = 'ImapSignInError'
  }
}

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Resolve the typed input to a server record, or say in plain words what is wrong. Pure. */
export function resolveImapServer(i: ImapSignInInput): ImapServerRecord {
  if (!ADDRESS.test(i.address.trim())) throw new ImapSignInError('invalid_input', t('notAddress'))
  if (!i.password) throw new ImapSignInError('invalid_input', t('enterPassword'))
  const user = (i.user ?? i.address).trim()
  if (i.preset) {
    const p = imapPreset(i.preset)
    if (!p) throw new ImapSignInError('invalid_input', t('unknownProvider', { name: i.preset }))
    return { preset: p.id, imapHost: p.imapHost, imapPort: p.imapPort, smtpHost: p.smtpHost, smtpPort: p.smtpPort, user }
  }
  const imapHost = (i.imapHost ?? '').trim().toLowerCase()
  const smtpHost = (i.smtpHost ?? '').trim().toLowerCase() || imapHost.replace(/^imap\./, 'smtp.')
  if (!HOST.test(imapHost) || !HOST.test(smtpHost)) throw new ImapSignInError('invalid_input', t('plainServer'))
  return { imapHost, imapPort: 993, smtpHost, smtpPort: 465, user }
}

/** The sentence the connect screen shows for a failed login, specific to the provider where that helps. */
export function describeImapFailure(e: unknown, server: Pick<ImapServerRecord, 'preset'>): ImapSignInError {
  if (e instanceof ImapSignInError) return e
  const hint = server.preset === 'icloud' ? ` ${t('hintIcloud')}`
    : server.preset === 'yahoo' ? ` ${t('hintYahoo')}`
    : server.preset === 'fastmail' ? ` ${t('hintFastmail')}`
    : ` ${t('hintOther')}`
  if (e instanceof SignInNeededError) return new ImapSignInError('wrong_password', `${t('signInRefused')}${hint}`)
  if (e instanceof EmailProviderError) {
    if (e.code === 'unauthorized') return new ImapSignInError('wrong_password', `${t('passwordRefused')}${hint}`)
    if (e.code === 'invalid_argument' && e.message.includes('declined in the system dialog')) return new ImapSignInError('host_rejected', t('declinedQuestion'))
    if (e.code === 'invalid_argument' && /host_rejected|registered|allowed/.test(e.message)) return new ImapSignInError('host_rejected', t('serverNameRefused'))
    // The server was reached and said why, or the keychain did: that sentence is the useful one.
    if (e.code === 'rate_limited' || e.message.includes('keychain')) return new ImapSignInError('server_error', e.message)
    return new ImapSignInError('host_unreachable', t('unreachable'))
  }
  return new ImapSignInError('server_error', t('unreadableAnswer'))
}

/**
 * What the platform supplies for an IMAP account: the transport for one account (the desktop app's talks to Rust, which holds the password), the
 * two steps only a sign-in takes (register the hosts, hand over the password) and the removal of a stored password. No secret passes through here
 * except the typed password, handed on and not kept.
 */
export interface ImapPlatform {
  transportFor(accountId: string, server: ImapServerRecord): ImapTransport & { registerHosts(): Promise<void>; setPassword(password: string): Promise<void> }
  clearPassword(accountId: string): Promise<void>
}

const accountOf = (rec: Pick<AccountRecord, 'id' | 'address' | 'displayName' | 'aieliaMayRead' | 'excludedFolders' | 'excludedSenders'>) => ({
  id: rec.id, provider: 'imap' as const, address: rec.address, displayName: rec.displayName, aieliaMayRead: rec.aieliaMayRead,
  excludedFolders: rec.excludedFolders, excludedSenders: rec.excludedSenders,
})

/** Build the provider for a saved account (the password is already in the keychain). Wrapped so a switched-off action is refused before the server. */
export function buildImapProvider(platform: ImapPlatform, rec: AccountRecord, permissions: () => AccountPermissions = () => rec.permissions): EmailProvider {
  if (rec.route !== 'imap' || !rec.server) throw new ImapSignInError('invalid_input', t('notImap'))
  const preset = rec.server.preset ? imapPreset(rec.server.preset) : undefined
  const inner = new ImapEmailProvider({ account: accountOf(rec), transport: platform.transportFor(rec.id, rec.server), appendToSent: preset ? !preset.savesSentCopy : true })
  return new GuardedProvider(inner, permissions)
}

/** The server hosts must be registered with Rust again after every start (the allow-list is in memory); the password is not touched. */
export async function reopenImapAccount(platform: ImapPlatform, rec: AccountRecord): Promise<EmailProvider> {
  if (!rec.server) throw new ImapSignInError('invalid_input', t('notImap'))
  await platform.transportFor(rec.id, rec.server).registerHosts()
  return buildImapProvider(platform, rec)
}

export interface ImapSignInDeps { platform: ImapPlatform; store: AccountStore; newId?: () => string; now?: () => Date }

/** Connect one account. Returns the saved record and a ready provider; on failure nothing is left in the keychain or the store. */
export async function signInImap(deps: ImapSignInDeps, input: ImapSignInInput): Promise<{ record: AccountRecord; provider: EmailProvider }> {
  const server = resolveImapServer(input)
  const address = input.address.trim()
  const existing = (await deps.store.list()).find((a) => a.route === 'imap' && a.address.toLowerCase() === address.toLowerCase())
  if (existing) throw new ImapSignInError('duplicate', t('alreadyConnected'))
  const id = `imap:${(deps.newId ?? (() => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)))()}`
  const transport = deps.platform.transportFor(id, server)
  const preset = server.preset ? imapPreset(server.preset) : undefined
  let stored = false
  try {
    await transport.registerHosts()
    await transport.setPassword(input.password)
    stored = true
    const record: AccountRecord = {
      id, route: 'imap', address, displayName: preset ? `${preset.label}: ${address}` : address, server, aieliaMayRead: false,
      permissions: normalisePermissions(input.permissions), excludedFolders: [], excludedSenders: [], windowDays: input.windowDays ?? 30,
      createdAt: (deps.now ?? (() => new Date()))().toISOString(),
    }
    const provider = buildImapProvider(deps.platform, record)
    await provider.listFolders() // the login test
    try { await deps.store.add(record) } catch (e) { throw new ImapSignInError('server_error', `The sign-in worked, but the account could not be saved: ${e instanceof Error ? e.message : String(e)} Nothing was kept.`) }
    return { record, provider }
  } catch (e) {
    if (stored) await deps.platform.clearPassword(id).catch(() => undefined)
    throw describeImapFailure(e, server)
  }
}

/** Sign out and forget: the password leaves the keychain, then the record is removed. */
export async function removeImapAccount(deps: ImapSignInDeps, id: string): Promise<void> {
  await deps.platform.clearPassword(id)
  await deps.store.remove(id)
}

// ---- filling the form from Apple Mail ---------------------------------------------------------------------------------------

/** What the sign-in form takes from an Apple Mail account. Never a password: Mail does not give one and this does not ask for it. */
export interface ImapSuggestion {
  accountId: string
  /** Mail's own name for the account, for the list. */
  label: string
  /** Set when the server is one of the presets (so the form shows its name and the hint for that provider). */
  preset?: string
  address: string
  user: string
  imapHost: string
  smtpHost: string
  /** False when Aielia cannot use the account this way; `reason` says why in plain words. */
  supported: boolean
  reason?: string
}

/**
 * Turn Mail's description of an account into form values. Only an IMAP-style account on the secure port can be signed in to here, so the others
 * are listed with the reason instead of being hidden (a POP account, an Exchange account with no IMAP server, a server on another port).
 */
export function suggestImapSettings(d: MailAccountDetails): ImapSuggestion {
  const address = d.addresses[0] ?? (d.user.includes('@') ? d.user : '')
  const base = { accountId: d.id, label: d.name || address || 'Account', address, user: d.user || address, imapHost: d.host.toLowerCase(), smtpHost: d.outgoingHost.toLowerCase() }
  const no = (reason: string): ImapSuggestion => ({ ...base, supported: false, reason })
  const kind = d.kind.toLowerCase()
  if (kind === 'pop') return no(t('popAccount'))
  const icloud = kind === 'icloud'
  const host = icloud && !base.imapHost ? 'imap.mail.me.com' : base.imapHost
  if (!host) return no(t('noServer'))
  if (!address) return no(t('noAddress'))
  if (!icloud && d.port && d.port !== 993) return no(t('securePort', { port: String(d.port) }))
  const preset = IMAP_PRESETS.find((p) => p.imapHost === host)
  return { ...base, imapHost: host, smtpHost: preset?.smtpHost ?? (base.smtpHost || host.replace(/^imap\./, 'smtp.')), ...(preset ? { preset: preset.id } : {}), supported: true }
}
