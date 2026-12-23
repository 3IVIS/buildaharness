import { normalisePermissions, type AccountPermissions } from './guarded-provider'
import type { SettingsStore } from '../parts/settings-store'

/**
 * The accounts the owner has connected (plans/aielia_email_sign_in_routes_plan.html, 5.3 and 5.4). A record holds what is needed to
 * rebuild the account and nothing secret: no token, no password, no code. Those live only in the OS keychain, under the account id,
 * and are reached by Rust. No `node:*`, no DOM imports.
 */
export type RouteId = 'apple_mail' | 'imap' | 'graph' | 'gmail' | 'imap_oauth' | 'proton_bridge' | 'files'

export interface ImapServerRecord { preset?: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; user: string }

export interface AccountRecord {
  id: string
  route: RouteId
  address: string
  displayName: string
  /** IMAP routes only. */
  server?: ImapServerRecord
  /** The per-account read switch: may the text of this account's mail go to the AI. Off until the person turns it on. */
  aieliaMayRead: boolean
  /** Set when the person has changed the read switch. A stored "on" without it was written by signing in, which was never a choice. */
  readChosen?: true
  permissions: AccountPermissions
  excludedFolders: string[]
  excludedSenders: string[]
  /** Review window the owner picked, in days. */
  windowDays: 7 | 30 | 90 | 365
  createdAt: string
}

/** Where the list is kept: the app's settings. */
export type AccountSettings = SettingsStore

const KEY = 'email.accounts.v1'
/** A field that must never be stored. A record containing one is rejected on write and dropped on read. */
const SECRET_KEYS = ['password', 'passwd', 'token', 'accesstoken', 'refreshtoken', 'secret', 'code', 'verifier', 'apppassword']

export class AccountStoreError extends Error {
  constructor(public readonly code: 'secret_in_record' | 'duplicate' | 'not_found' | 'invalid', message: string) { super(message); this.name = 'AccountStoreError' }
}

function hasSecretField(v: unknown, depth = 0): boolean {
  if (!v || typeof v !== 'object' || depth > 4) return false
  return Object.entries(v as Record<string, unknown>).some(([k, x]) => SECRET_KEYS.includes(k.toLowerCase()) || hasSecretField(x, depth + 1))
}

const ROUTES: RouteId[] = ['apple_mail', 'imap', 'graph', 'gmail', 'imap_oauth', 'proton_bridge', 'files']

function clean(raw: unknown): AccountRecord | undefined {
  if (!raw || typeof raw !== 'object' || hasSecretField(raw)) return undefined
  const r = raw as Partial<AccountRecord>
  if (typeof r.id !== 'string' || !r.id || typeof r.address !== 'string' || !r.route || !ROUTES.includes(r.route)) return undefined
  const w = r.windowDays
  return {
    id: r.id, route: r.route, address: r.address, displayName: typeof r.displayName === 'string' ? r.displayName : r.address,
    ...(r.server ? { server: r.server } : {}),
    aieliaMayRead: r.aieliaMayRead === true && r.readChosen === true,
    ...(r.readChosen === true ? { readChosen: true as const } : {}),
    permissions: normalisePermissions(r.permissions),
    excludedFolders: Array.isArray(r.excludedFolders) ? r.excludedFolders.filter((x) => typeof x === 'string') : [],
    excludedSenders: Array.isArray(r.excludedSenders) ? r.excludedSenders.filter((x) => typeof x === 'string') : [],
    windowDays: w === 7 || w === 30 || w === 90 || w === 365 ? w : 30,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
  }
}

export class AccountStore {
  constructor(private readonly settings: AccountSettings) {}

  async list(): Promise<AccountRecord[]> {
    const raw = await this.settings.getSetting(KEY)
    return Array.isArray(raw) ? raw.map(clean).filter((x): x is AccountRecord => x !== undefined) : []
  }
  async get(id: string): Promise<AccountRecord | undefined> { return (await this.list()).find((a) => a.id === id) }

  async add(rec: AccountRecord): Promise<void> {
    if (hasSecretField(rec)) throw new AccountStoreError('secret_in_record', 'An account record must not hold a password or token.')
    const c = clean(rec)
    if (!c) throw new AccountStoreError('invalid', 'That account record is not valid.')
    const all = await this.list()
    if (all.some((a) => a.id === c.id || (a.route === c.route && a.address.toLowerCase() === c.address.toLowerCase()))) throw new AccountStoreError('duplicate', 'That account is already connected.')
    await this.settings.setSetting(KEY, [...all, c])
  }

  async update(id: string, patch: Partial<Omit<AccountRecord, 'id' | 'route'>>): Promise<AccountRecord> {
    if (hasSecretField(patch)) throw new AccountStoreError('secret_in_record', 'An account record must not hold a password or token.')
    const all = await this.list()
    const i = all.findIndex((a) => a.id === id)
    if (i < 0) throw new AccountStoreError('not_found', 'No such account.')
    const merged = clean({ ...all[i]!, ...patch, ...(patch.aieliaMayRead === undefined ? {} : { readChosen: true as const }), permissions: { ...all[i]!.permissions, ...(patch.permissions ?? {}) } })!
    all[i] = merged
    await this.settings.setSetting(KEY, all)
    return merged
  }

  async remove(id: string): Promise<void> { await this.settings.setSetting(KEY, (await this.list()).filter((a) => a.id !== id)) }
}

// ---- sign-in state -------------------------------------------------------------------------------------------------------

export type SignInState =
  | { kind: 'signed_out' }
  | { kind: 'signing_in' }
  | { kind: 'ready' }
  | { kind: 'sign_in_needed'; reason: string }
  | { kind: 'error'; reason: string }

export type SignInEvent =
  | { type: 'begin' }
  | { type: 'success' }
  | { type: 'denied'; reason: string }
  | { type: 'failed'; reason: string }
  | { type: 'rejected'; reason: string }
  | { type: 'sign_out' }
  | { type: 'cancel' }

/** The one transition function every route shares. Unknown events for a state leave it unchanged, so a late event cannot corrupt it. */
export function nextSignInState(s: SignInState, e: SignInEvent): SignInState {
  switch (e.type) {
    case 'begin': return s.kind === 'signing_in' ? s : { kind: 'signing_in' }
    case 'success': return s.kind === 'signing_in' ? { kind: 'ready' } : s
    case 'denied': return s.kind === 'signing_in' ? { kind: 'signed_out' } : s
    case 'failed': return s.kind === 'signing_in' ? { kind: 'error', reason: e.reason } : s
    case 'cancel': return s.kind === 'signing_in' ? { kind: 'signed_out' } : s
    // A password changed or a token was refused while the account was in use: the cache stays readable, one button signs in again.
    case 'rejected': return s.kind === 'ready' ? { kind: 'sign_in_needed', reason: e.reason } : s
    case 'sign_out': return { kind: 'signed_out' }
  }
}

/** The plain sentence the account list shows for a state. */
export function describeSignInState(s: SignInState): string {
  switch (s.kind) {
    case 'signed_out': return 'Not signed in'
    case 'signing_in': return 'Signing in…'
    case 'ready': return 'Connected'
    case 'sign_in_needed': return `Sign in again: ${s.reason}`
    case 'error': return `Could not sign in: ${s.reason}`
  }
}
