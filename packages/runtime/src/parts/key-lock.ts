// An optional passphrase lock for the secrets an app keeps in a key-value store (a browser's localStorage). Off until a passphrase is set.
// Once set, the named secret fields of the named records are taken out of those records and kept together, encrypted (PBKDF2 and AES-GCM),
// under `lockKey`; `storage` hands the records back whole while unlocked and without the secrets while locked. It cannot recover a forgotten
// passphrase: `forget()` drops the secrets and leaves everything else, so a person is never shut out of the app.
import type { ConnectionStorage } from './own-connection'

export type KeyLockState = 'off' | 'locked' | 'unlocked'

export interface KeyLockOptions {
  /** Where the records and the lock live. */
  storage: ConnectionStorage
  /** The key the encrypted secrets are kept under. */
  lockKey: string
  /** The records that may hold secrets, each a JSON object. Everything else passes through untouched. */
  records: readonly string[]
  /** The fields of those records that are secrets. */
  fields: readonly string[]
  /**
   * Where an opened lock is remembered so that the next page does not ask again: a browser tab's `sessionStorage`. The derived key is held
   * there, so anyone who can read it can open the secrets until it is cleared. Without it the passphrase is asked for on every page.
   */
  session?: ConnectionStorage
  /** For tests; the platform's own by default. */
  crypto?: Crypto
  /** PBKDF2 rounds for a new lock. */
  iterations?: number
  /** A background write of the encrypted secrets failed. */
  onFail?(err: unknown): void
}

export interface KeyLock {
  state(): KeyLockState
  /** Whether this page can encrypt at all (a page served without https cannot). */
  available(): boolean
  /** The store to read and write the records through. */
  readonly storage: ConnectionStorage
  /** Sets the passphrase and moves the secrets already saved behind it. */
  enable(passphrase: string): Promise<void>
  /** False when the passphrase does not open the lock. */
  unlock(passphrase: string): Promise<boolean>
  /** Opens with what `session` remembers. False when there is nothing remembered that still opens this lock. */
  resume(): Promise<boolean>
  /** Removes the passphrase and puts the secrets back in their records. Only while unlocked. */
  disable(): Promise<void>
  /** Removes the lock and every saved secret. Works while locked. */
  forget(): void
  /** Waits for writes still being encrypted. */
  flush(): Promise<void>
}

export const KEY_LOCK_ITERATIONS = 600_000

interface LockRecord { v: 1; salt: string; iterations: number; iv: string; data: string }
type Json = Record<string, unknown>
type Vault = Record<string, Json>

const toBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
const parseObject = (raw: string | null): Json | undefined => {
  if (raw === null) return undefined
  try {
    const v: unknown = JSON.parse(raw)
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : undefined
  } catch {
    return undefined
  }
}

export function createKeyLock(o: KeyLockOptions): KeyLock {
  const crypto = (): Crypto => o.crypto ?? globalThis.crypto
  let open: { salt: string; key: CryptoKey; vault: Vault } | undefined
  let queue: Promise<void> = Promise.resolve()

  const readLock = (): LockRecord | undefined => {
    let r: Json | undefined
    try { r = parseObject(o.storage.getItem(o.lockKey)) } catch { return undefined }
    if (!r || r.v !== 1) return undefined
    return typeof r.salt === 'string' && typeof r.iv === 'string' && typeof r.data === 'string' && typeof r.iterations === 'number' ? (r as unknown as LockRecord) : undefined
  }
  /** The open vault, if it is still the one the stored lock was made with (another tab may have changed it). */
  const openFor = (lock: LockRecord) => (open && open.salt === lock.salt ? open : undefined)

  const split = (record: Json): { rest: Json; secrets: Json } => {
    const rest: Json = {}
    const secrets: Json = {}
    for (const [k, v] of Object.entries(record)) {
      if (!o.fields.includes(k)) rest[k] = v
      else if (typeof v === 'string' && v !== '') secrets[k] = v
    }
    return { rest, secrets }
  }
  const put = (vault: Vault, record: string, secrets: Json | undefined): void => {
    if (secrets && Object.keys(secrets).length > 0) vault[record] = secrets
    else delete vault[record]
  }

  const derive = async (passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> => {
    const material = await crypto().subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
    return crypto().subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, Boolean(o.session), ['encrypt', 'decrypt'])
  }
  const seal = async (key: CryptoKey, salt: string, iterations: number, vault: Vault): Promise<void> => {
    const iv = crypto().getRandomValues(new Uint8Array(12))
    const data = await crypto().subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(vault)))
    const lock: LockRecord = { v: 1, salt, iterations, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }
    o.storage.setItem(o.lockKey, JSON.stringify(lock))
  }
  const unseal = async (key: CryptoKey, lock: LockRecord): Promise<Vault> => {
    const plain = await crypto().subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(lock.iv) }, key, fromBase64(lock.data))
    return JSON.parse(new TextDecoder().decode(plain)) as Vault
  }

  const sessionKey = `${o.lockKey}.session`
  // Remembering is a convenience: a store that is full, blocked or missing only means the passphrase is asked for again.
  const remember = async (session: NonNullable<typeof open>): Promise<void> => {
    if (!o.session) return
    try {
      const raw = await crypto().subtle.exportKey('raw', session.key)
      o.session.setItem(sessionKey, JSON.stringify({ salt: session.salt, key: toBase64(new Uint8Array(raw)) }))
    } catch { /* see above */ }
  }
  const forgetRemembered = (): void => {
    try { o.session?.removeItem(sessionKey) } catch { /* see above */ }
  }

  /** Writes one record's secrets into the stored vault, keeping what another tab has put there for the others. */
  const persist = (record: string): void => {
    const session = open
    if (!session) return
    queue = queue.then(async () => {
      const lock = readLock()
      if (!lock || lock.salt !== session.salt) return
      const stored = await unseal(session.key, lock)
      put(stored, record, session.vault[record])
      await seal(session.key, lock.salt, lock.iterations, stored)
    }).catch((err) => o.onFail?.(err))
  }

  /** Secrets still lying in a record in plain text (saved by a tab opened before the lock was set) are moved behind it. */
  const sweep = async (session: NonNullable<typeof open>, iterations: number): Promise<void> => {
    const stripped: [string, Json][] = []
    for (const record of o.records) {
      const found = parseObject(o.storage.getItem(record))
      if (!found) continue
      const { rest, secrets } = split(found)
      if (Object.keys(secrets).length === 0) continue
      put(session.vault, record, { ...session.vault[record], ...secrets })
      stripped.push([record, rest])
    }
    if (stripped.length === 0) return
    // The encrypted copy is written first, so an interruption never loses a key.
    await seal(session.key, session.salt, iterations, session.vault)
    for (const [record, rest] of stripped) o.storage.setItem(record, JSON.stringify(rest))
  }

  const storage: ConnectionStorage = {
    getItem(name) {
      const raw = o.storage.getItem(name)
      const lock = o.records.includes(name) ? readLock() : undefined
      const record = lock ? parseObject(raw) : undefined
      if (!lock || !record) return raw
      const session = openFor(lock)
      const { rest, secrets } = split(record)
      return JSON.stringify(session ? { ...rest, ...session.vault[name], ...secrets } : rest)
    },
    setItem(name, value) {
      const lock = o.records.includes(name) ? readLock() : undefined
      const record = lock ? parseObject(value) : undefined
      if (!lock || !record) { o.storage.setItem(name, value); return }
      const session = openFor(lock)
      const { rest, secrets } = split(record)
      if (!session) {
        if (Object.keys(secrets).length > 0) throw new Error('The saved keys are locked. Reload the page and enter your passphrase.')
        o.storage.setItem(name, value)
        return
      }
      put(session.vault, name, secrets)
      o.storage.setItem(name, JSON.stringify(rest))
      persist(name)
    },
    removeItem(name) {
      o.storage.removeItem(name)
      const lock = o.records.includes(name) ? readLock() : undefined
      const session = lock && openFor(lock)
      if (!session) return
      delete session.vault[name]
      persist(name)
    },
  }

  return {
    storage,
    state() {
      const lock = readLock()
      return !lock ? 'off' : openFor(lock) ? 'unlocked' : 'locked'
    },
    available: () => Boolean(crypto()?.subtle),
    async enable(passphrase) {
      if (readLock()) throw new Error('A passphrase is already set.')
      if (!passphrase) throw new Error('Enter a passphrase.')
      const saltBytes = crypto().getRandomValues(new Uint8Array(16))
      const iterations = o.iterations ?? KEY_LOCK_ITERATIONS
      const session = { salt: toBase64(saltBytes), key: await derive(passphrase, saltBytes, iterations), vault: {} as Vault }
      await seal(session.key, session.salt, iterations, session.vault)
      open = session
      await sweep(session, iterations)
      await remember(session)
    },
    async unlock(passphrase) {
      const lock = readLock()
      if (!lock) return true
      let session: NonNullable<typeof open>
      try {
        const key = await derive(passphrase, fromBase64(lock.salt), lock.iterations)
        session = { salt: lock.salt, key, vault: await unseal(key, lock) }
      } catch {
        return false
      }
      open = session
      await sweep(session, lock.iterations)
      await remember(session)
      return true
    },
    async resume() {
      const lock = readLock()
      if (!lock) return true
      let session: NonNullable<typeof open>
      try {
        const kept = parseObject(o.session?.getItem(sessionKey) ?? null)
        // A lock set again since has another salt.
        if (!kept || kept.salt !== lock.salt || typeof kept.key !== 'string') return false
        const key = await crypto().subtle.importKey('raw', fromBase64(kept.key), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt'])
        session = { salt: lock.salt, key, vault: await unseal(key, lock) }
      } catch {
        forgetRemembered()
        return false
      }
      open = session
      await sweep(session, lock.iterations)
      return true
    },
    async disable() {
      await queue
      const lock = readLock()
      if (!lock) return
      const session = openFor(lock)
      if (!session) throw new Error('Unlock the keys first.')
      const vault = await unseal(session.key, lock)
      // The records are written first, so an interruption never loses a key.
      for (const [name, secrets] of Object.entries(vault)) {
        const record = parseObject(o.storage.getItem(name))
        if (record) o.storage.setItem(name, JSON.stringify({ ...record, ...secrets }))
      }
      o.storage.removeItem(o.lockKey)
      forgetRemembered()
      open = undefined
    },
    forget() {
      open = undefined
      forgetRemembered()
      for (const name of o.records) {
        const record = parseObject(o.storage.getItem(name))
        if (record) o.storage.setItem(name, JSON.stringify(split(record).rest))
      }
      o.storage.removeItem(o.lockKey)
    },
    flush: () => queue,
  }
}
