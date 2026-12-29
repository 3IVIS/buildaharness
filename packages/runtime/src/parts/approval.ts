// Approval bound to what was shown (README.md, "Approval"). An action is staged, previewed, and applied only when the caller
// gives back the fingerprint of the preview it saw. A record at rest is untrusted: it is parsed and previewed again.
// The fingerprint covers what would be done (kind, payload, basis) and what was shown (summary, details, warnings,
// reversible, items), so a preview must give the same words every time it is asked about the same state.
import { canonicalJson, sha256Hex } from './canonical'

export interface Shown {
  /** One line: what will happen. */
  summary: string
  /** The full preview (diff, command and folder, whole message). */
  details?: string
  /** Present when the person may untick some of them. */
  items?: { id: string; label: string }[]
  warnings?: string[]
  reversible: boolean
}

export interface Pending<P = unknown> {
  id: string
  kind: string
  payload: P
  /** The state the preview was computed against. */
  basis: unknown
  shown: Shown
  /** SHA-256 of canonical JSON {kind, payload, basis, shown}, plus `origin` and `unknownOutcomes` when set. See `fingerprintOf`. */
  fingerprint: string
  stagedAt: string
  origin?: 'user' | 'untrusted'
  nextId?: string
  chainedFrom?: boolean
  /** Attempts that may have taken effect. Above zero the preview warns, and earlier approvals no longer match. */
  unknownOutcomes?: number
  /** Set by a codec for a record read from a shape with no fingerprint (Chat's version 1): it is listed and removable, never approvable. */
  legacy?: boolean
  /** Set by the store: someone is applying it, or was when their process ended. It cannot be approved. */
  claimed?: boolean
}

export interface ApplyContext {
  /** The approved items that still apply: never one that was not shown. */
  items?: string[]
  signal?: AbortSignal
  /** The basis of the preview just checked against the approval. */
  basis: unknown
}

export interface ActionKind<P, R> {
  /** A record on disk is untrusted: return the payload or throw. */
  parse(raw: unknown): P
  /**
   * Must be free of effects, and put into `basis` every piece of state that must not change between approval and effect.
   * `shown` is part of the approval: for the same payload and state it must give the same text. No clock ("2 minutes
   * ago"), random ids or other words that change by themselves: such a preview can never be approved. The order of
   * `warnings` and `items` does not matter.
   */
  preview(payload: P): Promise<{ shown: Shown; basis: unknown }>
  /** Throw NotAppliedError only when nothing happened; any other throw counts as "may have happened". */
  apply(payload: P, ctx: ApplyContext): Promise<R>
  /** Actions with the same key are checked and applied one at a time, so the second sees what the first did. */
  lockKey?(payload: P): string
  maybeAppliedWarning?: string
  /** Approved by id after a yes in the conversation: a legacy record (no stored fingerprint) of this kind is approvable. See `trustedByConversation`. */
  trusted?: boolean
}

export class NotAppliedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotAppliedError'
  }
}

export const MAYBE_APPLIED_WARNING = 'An earlier attempt failed part way: this may already have been done. Check before approving again.'
const ABANDONED = 'An earlier approval of this did not finish: it may have been done. It will not run again by itself.'

export interface PendingStore {
  put(p: Pending): Promise<void>
  get(id: string): Promise<Pending | undefined>
  list(): Promise<Pending[]>
  /** Exactly one caller wins; the record stays visible as `claimed`. */
  claim(id: string): Promise<Pending | undefined>
  /** Put a claimed record back. */
  release(p: Pending): Promise<void>
  remove(id: string): Promise<void>
}

export type ApproveResult<R> =
  | { status: 'applied'; result: R; next?: Pending }
  | { status: 'refused'; reason: 'unknown' | 'in_progress' | 'changed' | 'invalid'; current?: Pending; error?: string }
  | { status: 'not_applied'; error: string }
  | { status: 'outcome_unknown'; error: string; current?: Pending }

export interface Approvals {
  stage(kind: string, payload: unknown, opts?: { origin?: 'user' | 'untrusted' }): Promise<Pending>
  approve(id: string, fingerprint: string, opts?: { items?: string[]; signal?: AbortSignal }): Promise<ApproveResult<unknown>>
  /** False when there is nothing to reject, or it is being applied. */
  reject(id: string): Promise<boolean>
  get(id: string): Promise<Pending | undefined>
  list(): Promise<Pending[]>
  sweep(maxAgeMs: number): Promise<string[]>
  /**
   * Makes an abandoned claimed record approvable again, with the may-have-been-done warning and a new fingerprint.
   * Call only when no other process can still be applying it.
   */
  recover(id: string): Promise<Pending | undefined>
}

const copy = <T>(value: T): T => structuredClone(value)
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function memoryStore(): PendingStore {
  const records = new Map<string, { record: Pending; claimed: boolean }>()
  const view = (e: { record: Pending; claimed: boolean }): Pending => ({ ...copy(e.record), ...(e.claimed ? { claimed: true } : {}) })
  const set = (p: Pending): void => {
    const { claimed: _claimed, ...record } = p
    records.set(p.id, { record: copy(record), claimed: false })
  }
  return {
    async put(p) { set(p) },
    async get(id) { const e = records.get(id); return e && view(e) },
    async list() { return [...records.values()].map(view) },
    async claim(id) {
      const e = records.get(id)
      if (!e || e.claimed) return undefined
      e.claimed = true
      return copy(e.record)
    },
    async release(p) { set(p) },
    async remove(id) { records.delete(id) },
  }
}

/** The fixed preview of a record approved by id after a yes in the conversation (approval-trusted.ts). */
export const TRUSTED_SHOWN: Shown = { summary: 'Approved by id after a yes in the conversation', reversible: false }

type Item = NonNullable<Shown['items']>[number]

/** `shown` as hashed: the fields a person reads, lists in a fixed order. */
function shownForHash(shown: Shown, items: readonly Item[] | undefined): Record<string, unknown> {
  const sorted = (xs: unknown[]): string[] => xs.map((x) => canonicalJson(x)).sort()
  return {
    summary: shown.summary,
    details: shown.details,
    reversible: shown.reversible,
    ...(shown.warnings?.length ? { warnings: sorted(shown.warnings) } : {}),
    ...(items ? { items: sorted(items.map(({ id, label }) => ({ id, label }))) } : {}),
  }
}

/**
 * The one definition of the fingerprint. `shown` is left out only for a record whose preview is the fixed `TRUSTED_SHOWN`
 * (a constant binds nothing), which keeps the fingerprints already stored for such records valid.
 */
export function fingerprintOf(o: {
  kind: string
  payload: unknown
  basis: unknown
  origin?: string | undefined
  attempts: number
  shown?: Record<string, unknown>
}): Promise<string> {
  return sha256Hex(canonicalJson({
    kind: o.kind, payload: o.payload, basis: o.basis,
    ...(o.shown ? { shown: o.shown } : {}),
    ...(o.origin ? { origin: o.origin } : {}),
    ...(o.attempts > 0 ? { attempts: o.attempts } : {}),
  }))
}

interface Composed {
  payload: unknown
  shown: Shown
  basis: unknown
  /** To compare with an approval of what was shown before: over the items listed then. */
  fingerprint: string
  /** For this preview shown as new: over its own items. */
  fresh: string
}

export function createApprovals(o: {
  kinds: Record<string, ActionKind<any, any>>  
  store: PendingStore
  now?: () => number
  newId?: () => string
}): Approvals {
  const { store } = o
  const now = o.now ?? Date.now
  const newId = o.newId ?? (() => globalThis.crypto.randomUUID())
  /** Ids this instance is working on, added before the first wait. */
  const busy = new Set<string>()
  const locks = new Map<string, Promise<unknown>>()

  function kindOf(name: string): ActionKind<unknown, unknown> {
    if (!Object.prototype.hasOwnProperty.call(o.kinds, name)) throw new Error(`Unknown kind of action "${name}"`)
    return o.kinds[name] as ActionKind<unknown, unknown>
  }
  /** Through JSON, so what is hashed and applied is what a stored record gives back. */
  const parsePayload = (kind: ActionKind<unknown, unknown>, raw: unknown): unknown =>
    JSON.parse(JSON.stringify(kind.parse(raw) ?? null)) as unknown

  /**
   * `listed` is the items of the preview the person was given (the record's stored `shown.items`). One that has since gone
   * is hashed as it was listed, so it does not void the approval; one added since is not covered, and so never applied.
   * A listed item whose label changed does void it.
   */
  async function compose(record: Pick<Pending, 'kind' | 'payload' | 'origin' | 'unknownOutcomes'>, listed?: unknown): Promise<Composed> {
    const kind = kindOf(record.kind)
    const payload = parsePayload(kind, record.payload)
    const preview = await kind.preview(copy(payload))
    const basis = JSON.parse(JSON.stringify(preview.basis ?? null)) as unknown
    const attempts = record.unknownOutcomes ?? 0
    const warnings = [...(attempts > 0 ? [kind.maybeAppliedWarning ?? MAYBE_APPLIED_WARNING] : []), ...(preview.shown.warnings ?? [])]
    const shown: Shown = { ...preview.shown, ...(warnings.length ? { warnings } : {}) }
    const fixed = canonicalJson(shownForHash(preview.shown, preview.shown.items)) === canonicalJson(shownForHash(TRUSTED_SHOWN, undefined))
    const hash = (items: readonly Item[] | undefined): Promise<string> => fingerprintOf({
      kind: record.kind, payload, basis, origin: record.origin, attempts,
      ...(fixed ? {} : { shown: shownForHash(shown, items) }),
    })
    const current = shown.items
    const before = Array.isArray(listed)
      ? (listed as unknown[]).filter((i): i is Item => typeof (i as Item | null)?.id === 'string' && typeof (i as Item).label === 'string')
      : undefined
    const fresh = await hash(current)
    const fingerprint = current && before ? await hash(before.map((b) => current.find((c) => c.id === b.id) ?? b)) : fresh
    return { payload, basis, shown, fingerprint, fresh }
  }

  /** What a surface may show: computed now, never the preview stored beside the payload (anyone who can edit the file could word it). */
  async function view(record: Pending): Promise<Pending> {
    if (record.claimed) return record
    try {
      const staged = record.shown?.items
      const { fresh: _fresh, ...composed } = await compose(record, staged)
      if (Array.isArray(staged) && composed.shown.items) {
        composed.shown.items = composed.shown.items.filter((i) => staged.some((s) => s?.id === i.id))
      }
      return { ...record, ...composed }
    } catch (e) {
      // Nothing to approve: an empty fingerprint never matches.
      return { ...record, basis: null, fingerprint: '', shown: { summary: `${record.kind}: cannot be checked`, warnings: [message(e)], reversible: false } }
    }
  }

  async function exclusive<T>(key: string | undefined, work: () => Promise<T>): Promise<T> {
    if (key === undefined) return work()
    const run = (locks.get(key) ?? Promise.resolve()).then(work)
    const tail = run.then(() => undefined, () => undefined)
    locks.set(key, tail)
    try {
      return await run
    } finally {
      if (locks.get(key) === tail) locks.delete(key)
    }
  }

  /** The record is back to being pending with what the person must now be shown. */
  async function putBack(record: Pending): Promise<Pending> {
    await store.release(record)
    return record
  }

  async function approveClaimed(claimed: Pending, fingerprint: string, opts: { items?: string[]; signal?: AbortSignal }): Promise<ApproveResult<unknown>> {
    let kind: ActionKind<unknown, unknown>
    let key: string | undefined
    try {
      kind = kindOf(claimed.kind)
      key = kind.lockKey?.(parsePayload(kind, claimed.payload))
      // A record decoded from a shape that carried no preview or fingerprint (Chat's version 1) was never shown anything to
      // approve: only a kind approved by id after a yes in the conversation (`trusted`) may run it; its fingerprint is computed
      // over the stored payload now. Any other kind never applies it, whatever fingerprint is offered.
      if (claimed.legacy && !kind.trusted) throw new Error('This record has no fingerprint to approve.')
    } catch (e) {
      return { status: 'refused', reason: 'invalid', current: await view(await putBack(claimed)), error: message(e) }
    }
    return exclusive(key, async (): Promise<ApproveResult<unknown>> => {
      let composed: Composed
      try {
        composed = await compose(claimed, claimed.shown?.items)
      } catch (e) {
        return { status: 'refused', reason: 'invalid', current: await view(await putBack(claimed)), error: message(e) }
      }
      const { fresh, ...now } = composed
      const updated: Pending = { ...claimed, ...now, fingerprint: fresh }
      const changed = async (): Promise<ApproveResult<unknown>> => ({ status: 'refused', reason: 'changed', current: await putBack(updated) })
      if (fingerprint !== composed.fingerprint) return changed()
      const seen = claimed.shown
      const newWarning = seen !== undefined && (composed.shown.warnings ?? []).some((w) => !(seen.warnings ?? []).includes(w))
      if (newWarning || (seen?.reversible === true && !composed.shown.reversible)) return changed()

      const staged = (seen?.items ?? composed.shown.items)?.map((i) => i.id)
      if (opts.items && (opts.items.length === 0 || !staged || opts.items.some((i) => !staged.includes(i)))) {
        await putBack(claimed)
        return { status: 'refused', reason: 'invalid', current: await view(claimed), error: 'The items are not among those shown.' }
      }
      let items: string[] | undefined
      if (staged) {
        const stillThere = new Set((composed.shown.items ?? []).map((i) => i.id))
        items = [...new Set(opts.items ?? staged)].filter((i) => stillThere.has(i))
        if (items.length === 0) return changed()
      }
      if (opts.signal?.aborted) {
        await store.release(claimed)
        return { status: 'not_applied', error: 'Stopped before anything was done.' }
      }

      let result: unknown
      try {
        result = await kind.apply(copy(composed.payload), { basis: copy(composed.basis), ...(items ? { items } : {}), ...(opts.signal ? { signal: opts.signal } : {}) })
      } catch (e) {
        if (e instanceof NotAppliedError) {
          await store.release(claimed)
          return { status: 'not_applied', error: e.message }
        }
        return { status: 'outcome_unknown', error: message(e), current: await markUnknown(updated) }
      }
      // It is done. A record that cannot be removed stays claimed, which can never run it again.
      await store.remove(claimed.id).catch(() => undefined)
      const next = claimed.nextId === undefined ? undefined : await get(claimed.nextId).catch(() => undefined)
      return { status: 'applied', result, ...(next ? { next } : {}) }
    })
  }

  /** Back to pending with a new fingerprint and the warning. If that cannot be stored it stays claimed, which is also safe. */
  async function markUnknown(record: Pending): Promise<Pending> {
    const marked: Pending = { ...record, unknownOutcomes: (record.unknownOutcomes ?? 0) + 1 }
    delete marked.claimed
    let next: Pending
    try {
      const { fresh, ...now } = await compose(marked)
      next = { ...marked, ...now, fingerprint: fresh }
    } catch {
      const warning = o.kinds[record.kind]?.maybeAppliedWarning ?? MAYBE_APPLIED_WARNING
      next = { ...marked, fingerprint: '', shown: { ...marked.shown, warnings: [warning, ...(marked.shown?.warnings ?? [])] } }
    }
    try {
      await store.release(next)
      return next
    } catch {
      return { ...next, claimed: true }
    }
  }

  async function get(id: string): Promise<Pending | undefined> {
    const record = await store.get(id)
    return record && view(record)
  }

  async function alone<T>(id: string, otherwise: T, work: () => Promise<T>): Promise<T> {
    if (busy.has(id)) return otherwise
    busy.add(id)
    try {
      return await work()
    } finally {
      busy.delete(id)
    }
  }

  return {
    get,
    async list() {
      return Promise.all((await store.list()).map(view))
    },
    async stage(kind, payload, opts) {
      const draft = { kind, payload, ...(opts?.origin ? { origin: opts.origin } : {}) }
      const { fresh: _fresh, ...composed } = await compose(draft)
      const record: Pending = { id: newId(), stagedAt: new Date(now()).toISOString(), ...draft, ...composed }
      await store.put(record)
      return record
    },
    approve(id, fingerprint, opts = {}) {
      return alone<ApproveResult<unknown>>(id, { status: 'refused', reason: 'in_progress' }, async () => {
        const claimed = await store.claim(id)
        if (claimed) return approveClaimed(claimed, fingerprint, opts)
        const found = await store.get(id)
        if (!found) return { status: 'refused', reason: 'unknown' }
        return found.claimed ? { status: 'outcome_unknown', error: ABANDONED, current: found } : { status: 'refused', reason: 'in_progress' }
      })
    },
    reject(id) {
      return alone(id, false, async () => {
        if (!(await store.claim(id))) return false
        await store.remove(id)
        return true
      })
    },
    async sweep(maxAgeMs) {
      const swept: string[] = []
      for (const record of await store.list()) {
        if (record.claimed || !(now() - Date.parse(record.stagedAt) > maxAgeMs)) continue
        await alone(record.id, undefined, async () => {
          if (!(await store.claim(record.id))) return
          await store.remove(record.id)
          swept.push(record.id)
        })
      }
      return swept
    },
    recover(id) {
      return alone<Pending | undefined>(id, undefined, async () => {
        const found = await store.get(id)
        return found?.claimed ? markUnknown(found) : undefined
      })
    },
  }
}
