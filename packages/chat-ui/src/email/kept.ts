/**
 * What the Email screen must not lose when a component goes away: typed text, the outcome of an action, a job still running.
 *
 * A screen is torn down when the mailbox reloads, another account or app is picked, or a panel closes. Anything a person typed, or has not yet been
 * told, lives here instead, outside every component, and a job started by a screen that is gone still writes its result here. It is kept in memory
 * only (mail text is not written to disk), so it lasts as long as the page: a `beforeunload` question guards unsent messages.
 */
import { useCallback, useSyncExternalStore } from 'react'

const values = new Map<string, unknown>()
const listeners = new Set<() => void>()

const changed = (): void => { for (const l of [...listeners]) l() }
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const at = (scope: string, name: string): string => `${scope}\u0000${name}`

export function getKept<T>(scope: string, name: string, initial: () => T): T {
  const k = at(scope, name)
  if (!values.has(k)) values.set(k, initial())
  return values.get(k) as T
}

export function setKept<T>(scope: string, name: string, next: T | ((now: T) => T), initial: () => T): T {
  const now = getKept(scope, name, initial)
  const value = typeof next === 'function' ? (next as (n: T) => T)(now) : next
  if (!Object.is(value, now)) { values.set(at(scope, name), value); changed() }
  return value
}

/** Like `useState`, but the value outlives the component, and the setter still works after it is gone. */
export function useKept<T>(scope: string, name: string, initial: () => T): [T, (next: T | ((now: T) => T)) => void] {
  const value = useSyncExternalStore(subscribe, () => getKept(scope, name, initial))
  const set = useCallback((next: T | ((now: T) => T)) => { setKept(scope, name, next, initial) }, [scope, name]) // eslint-disable-line react-hooks/exhaustive-deps
  return [value, set]
}

let ids = 0
export const nextId = (): number => ++ids
const objectIds = new WeakMap<object, number>()
/** A stable number for an object, to keep state about it for as long as it is around. */
export function objectId(o: object): number {
  let id = objectIds.get(o)
  if (id === undefined) objectIds.set(o, (id = nextId()))
  return id
}

// ---- messages going out ---------------------------------------------------------------------------------------------

export interface Outgoing {
  /** Where the message is kept: `scope` is the mailbox, `key` the draft in it. */
  scope: string
  key: string
  subject: string
  to: string
  /** Sending, or saving to Drafts, where the account does not send. */
  how: 'send' | 'save'
}
export interface OutgoingState extends Outgoing {
  busy: boolean
  /** Why the last attempt did not succeed. */
  error?: string
  /** An earlier attempt may have delivered it: every later approval has to say so. */
  maybeSent?: boolean
  /** Still to be reported to the person. */
  report?: boolean
}

const OUT = 'outgoing'
const outId = (scope: string, key: string): string => `${scope}\u0001${key}`
const none = (): ReadonlyMap<string, OutgoingState> => new Map()
const outgoing = (): ReadonlyMap<string, OutgoingState> => getKept(OUT, 'all', none)
function put(id: string, next: OutgoingState | undefined): void {
  setKept(OUT, 'all', (all) => { const m = new Map(all); if (next) m.set(id, next); else m.delete(id); return m }, none)
}

export const outgoingOf = (scope: string, key: string): OutgoingState | undefined => outgoing().get(outId(scope, key))
export function useOutgoing(): ReadonlyMap<string, OutgoingState> { return useKept(OUT, 'all', none)[0] }
/** Clears the words of a failure; that the message may already have gone is remembered. */
export function clearOutgoingError(scope: string, key: string): void {
  const s = outgoingOf(scope, key)
  if (s && !s.busy) put(outId(scope, key), { ...s, error: undefined, report: false })
}

/**
 * Sends or saves one draft. Only one attempt per draft runs at a time, whichever screen asks, and its outcome is recorded here whether or not that
 * screen is still there. `done` runs on success before the draft stops being busy, so it can never be sent again in between.
 */
export async function deliver<T>(what: Outgoing, run: () => Promise<T>, done: (value: T) => void): Promise<{ error: unknown } | undefined> {
  const id = outId(what.scope, what.key)
  const before = outgoing().get(id)
  if (before?.busy) return undefined
  const maybeSent = before?.maybeSent
  put(id, { ...what, busy: true, ...(maybeSent ? { maybeSent } : {}) })
  let value: T
  try {
    value = await run()
  } catch (error) {
    const may = maybeSent || (error as { code?: unknown } | null)?.code === 'maybe_sent'
    put(id, { ...what, busy: false, report: true, error: error instanceof Error ? error.message : String(error), ...(may ? { maybeSent: true } : {}) })
    return { error }
  }
  try { done(value) } finally { put(id, undefined) }
  return undefined
}

// ---- drafts ---------------------------------------------------------------------------------------------------------

export interface KeptText { to?: readonly unknown[]; toText?: string; cc?: string; bcc?: string; subject?: string; body?: string }
/** The text being written in one mailbox, by draft key. */
export const draftsOf = <D extends KeptText>(scope: string): Map<string, D> => getKept(scope, 'drafts', () => new Map<string, D>())

/** The mailboxes (other than `scope`) that hold a message still being written, by address. */
export function unfinishedElsewhere(scope: string): string[] {
  const out: string[] = []
  for (const [k, v] of values) {
    const [s, name] = k.split('\u0000') as [string, string]
    if (name !== 'drafts' || s === scope || (v as Map<string, unknown>).size === 0) continue
    const address = values.get(at(s, 'address'))
    if (typeof address === 'string') out.push(address)
  }
  return out
}

/** Drops what is kept, for one mailbox or (without one) all of it: on disconnect and on "delete all data". A send still running stays until it ends. */
export function forgetKept(scope?: string): void {
  for (const k of [...values.keys()]) {
    const [s] = k.split('\u0000') as [string]
    if (s !== OUT && (scope === undefined || s === scope)) values.delete(k)
  }
  const left = [...outgoing()].filter(([, v]) => v.busy || (scope !== undefined && v.scope !== scope))
  values.set(at(OUT, 'all'), new Map(left))
  changed()
}
/**
 * What may be read of a mailbox changed. What was worked out from its mail is dropped, and earlier chat lines stay on the screen but are not sent to the
 * AI again (`historyFrom`): they can quote mail it may no longer see. What the person typed is left alone.
 */
export function privacyChanged(scope: string): void {
  for (const name of ['todo', 'spam', 'judged', 'notWaiting', 'hits']) values.delete(at(scope, name))
  values.set(at(scope, 'historyFrom'), nextId())
  changed()
}
/** Tests start each case from nothing. */
export function resetKept(): void { values.clear(); changed() }

function unsent(): boolean {
  if ([...outgoing().values()].some((s) => s.busy)) return true
  for (const [k, v] of values) {
    if (k.split('\u0000')[1] === 'drafts' && [...(v as Map<string, KeptText>).values()].some((d) => !!(d.body?.trim() || d.toText?.trim()))) return true
  }
  return false
}
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => { if (unsent()) { e.preventDefault(); e.returnValue = '' } })
}

