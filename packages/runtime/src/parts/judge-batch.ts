// Judge many items in batches, one model call per batch, with partial results (README.md, "Batch judgement"). A model failure
// never throws. Resume is running again: an item that already has a record on the same basis is not judged.
import type { ZodType, ZodTypeDef } from 'zod'
import type { Budget } from '@buildaharness/harness'
import type { MemoryAdapter } from '../memory/adapter'
import { mapList } from '../map-list'
import type { ProgressListener } from '../progress'
import { SpendCapReachedError } from '../spend'
import type { TextModel } from './ask-model'
import { parseModelJson } from './model-json'
import type { ItemSource } from '../mail/item-source'

export interface StoredRecord<R> {
  record: R
  basis?: string
  /** A person decided this: it is never overwritten. */
  pinned?: boolean
}

export interface RecordStore<R> {
  get(id: string): Promise<StoredRecord<R> | undefined>
  put(id: string, record: R, basis?: string): Promise<void>
}

export interface JudgeSpec<I, E, R> {
  id(item: I): string
  /** The item is judged again when this changes. */
  basis?(item: I): string | Promise<string>
  /** Decided without a model. */
  settle?(item: I): Promise<{ record: R } | { skip: string } | undefined>
  /** What the model is shown of one item. Permission and wrapping of outside text happen here. */
  render(item: I): Promise<{ text: string } | { skip: string }>
  system: string
  /** The user message of one batch. Default: the texts joined by a rule. */
  userMessage?(texts: string[]): string
  /** The answer is `{"<listKey>":[...]}`. */
  listKey: string
  /** One entry of the list, checked on its own: a bad one loses only itself. */
  entry: ZodType<E, ZodTypeDef, unknown>
  /** Which item an entry is about. An id not in the batch, or a second entry for one, is ignored. */
  entryId(entry: E): string
  /**
   * Turns the id as the model was shown it back into the item's own id, when `render` shows it changed (documents show a
   * name escaped: `documentJudgeParts` supplies this). An id that is not found this way is tried as it stands.
   */
  readId?(shown: string): string
  /** `undefined`: answered, nothing to keep. `null`: not usable, as if absent. */
  toRecord(entry: E, item: I): R | null | undefined
}

/**
 * The first thing that went wrong with a call. `message` can hold text from the provider or the model: show it as outside text.
 * - `call_failed`: `ask` threw (transport, refusal, a missing key, ...).
 * - `spend_cap`: the spending cap was reached (the run stops).
 * - `unreadable`: the model answered, but no entry of the answer could be read.
 */
export interface JudgeError {
  kind: 'call_failed' | 'spend_cap' | 'unreadable'
  message: string
}

/** One batch that was sent. */
export interface JudgedBatch<I> {
  ids: string[]
  items: I[]
  /** The call itself failed. */
  failed: boolean
  /** Ids of the batch that got a usable entry. */
  answered: string[]
  /** Why the batch got nothing: the call failed, or the answer was unreadable. */
  error?: JudgeError
}

export interface JudgeOptions<I, R> {
  /** The model. `signal` (the run's) is passed as `options.signal`. */
  ask: TextModel
  store: RecordStore<R>
  /** Items per call (default 20). */
  batchSize?: number
  /** Calls in flight at once (default 1). */
  concurrency?: number
  /** Judge items that already have a record too (pinned ones are still left alone). */
  again?: boolean
  /**
   * Cut the items still to judge into chunks of `batchSize` BEFORE they are rendered, then drop what a chunk's render skips (a withheld thread):
   * a chunk that loses some items is asked with fewer, and a chunk that loses all is not asked (20 listed, 4 withheld: one call of 16).
   * Default off: the readable items are batched together (the same items asked, fewer calls when some are withheld).
   */
  chunkBeforeRender?: boolean
  /** Asked before each batch: true sends no further batch. */
  shouldStop?: () => boolean
  signal?: AbortSignal
  budget?: Budget
  /** Items settled by the model step, of those to be sent. */
  progress?: { label: string; emit: ProgressListener }
  /** After each batch that was sent, in the order they finish. */
  onBatch?: (batch: JudgedBatch<I>, progress: { done: number; total: number }) => void
}

export type JudgeStatus = 'complete' | 'stopped' | 'aborted' | 'budget_exhausted' | 'spend_cap'

export interface JudgeResult<R> {
  status: JudgeStatus
  written: { id: string; record: R }[]
  /** Of `written`, the ids decided without a model. */
  settled: string[]
  /** Not sent: already judged on this basis. */
  alreadyDone: string[]
  /** `pinned`, or the reason `settle` or `render` gave. */
  skipped: { id: string; reason: string }[]
  /** Sent, answered or abandoned without a usable entry. */
  unanswered: string[]
  /** Their call failed. */
  failed: string[]
  /** Never sent. */
  notAsked: string[]
  /** Calls that failed, were refused by the spending cap, or answered with no readable entry. */
  failedCalls: number
  /** The first call error of the run, in the order they happened. Absent when every call went through and was readable. */
  firstError?: JudgeError
}

/** The readable entries of an answer. Anything unreadable gives none. */
export function readBatchEntries<E>(text: string, listKey: string, schema: ZodType<E, ZodTypeDef, unknown>): E[] {
  let raw: unknown
  try {
    raw = parseModelJson(text)
  } catch {
    return []
  }
  const list = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[listKey] : undefined
  if (!Array.isArray(list)) return []
  const out: E[] = []
  for (const item of list) {
    const parsed = schema.safeParse(item)
    if (parsed.success) out.push(parsed.data)
  }
  return out
}

const sizeOf = (n: number | undefined): number => Math.max(1, Math.floor(n ?? 20) || 1)
const isDone = (existing: StoredRecord<unknown> | undefined, basis: string | undefined): boolean =>
  existing !== undefined && (basis === undefined || existing.basis === basis)

/** How much work a run would be. Calls no model, renders nothing and writes nothing; items `settle` would decide are counted as to judge. */
export async function estimateBatch<I, R>(
  items: readonly I[],
  spec: { id(item: I): string; basis?(item: I): string | Promise<string> },
  store: Pick<RecordStore<R>, 'get'>,
  o: { batchSize?: number; again?: boolean } = {},
): Promise<{ total: number; alreadyDone: number; toJudge: number; calls: number }> {
  let alreadyDone = 0
  if (!o.again) {
    for (const item of items) if (isDone(await store.get(spec.id(item)), await spec.basis?.(item))) alreadyDone++
  }
  const toJudge = items.length - alreadyDone
  return { total: items.length, alreadyDone, toJudge, calls: Math.ceil(toJudge / sizeOf(o.batchSize)) }
}

/**
 * The items that have a record on their current basis, with the record: what a judgement is "now". A record made when the item
 * was different (its `basis` changed) is left out, so a later step never acts on a stale answer. Items judged by `settle` are in.
 */
export async function judgedRecords<I, R>(
  items: readonly I[],
  spec: { id(item: I): string; basis?(item: I): string | Promise<string> },
  store: Pick<RecordStore<R>, 'get'>,
): Promise<{ item: I; id: string; record: R }[]> {
  const out: { item: I; id: string; record: R }[] = []
  for (const item of items) {
    const id = spec.id(item)
    const stored = await store.get(id)
    if (stored && isDone(stored, await spec.basis?.(item))) out.push({ item, id, record: stored.record })
  }
  return out
}

export async function judgeBatch<I, E, R>(items: readonly I[], spec: JudgeSpec<I, E, R>, o: JudgeOptions<I, R>): Promise<JudgeResult<R>> {
  const out: JudgeResult<R> = { status: 'complete', written: [], settled: [], alreadyDone: [], skipped: [], unanswered: [], failed: [], notAsked: [], failedCalls: 0 }
  interface Ready { item: I; id: string; text: string; basis?: string; chunk: number }
  const ready: Ready[] = []
  const listSize = sizeOf(o.batchSize)
  let listed = 0

  for (const item of items) {
    const id = spec.id(item)
    const basis = await spec.basis?.(item)
    const existing = await o.store.get(id)
    if (!o.again && isDone(existing, basis)) {
      out.alreadyDone.push(id)
      continue
    }
    if (existing?.pinned) {
      out.skipped.push({ id, reason: 'pinned' })
      continue
    }
    const decided = await spec.settle?.(item)
    if (decided && 'skip' in decided) {
      out.skipped.push({ id, reason: decided.skip })
      continue
    }
    if (decided) {
      await o.store.put(id, decided.record, basis)
      out.written.push({ id, record: decided.record })
      out.settled.push(id)
      continue
    }
    const chunk = o.chunkBeforeRender ? Math.floor(listed++ / listSize) : 0
    const rendered = await spec.render(item)
    if ('skip' in rendered) out.skipped.push({ id, reason: rendered.skip })
    else ready.push({ item, id, text: rendered.text, chunk, ...(basis !== undefined ? { basis } : {}) })
  }

  const size = sizeOf(o.batchSize)
  const batches: Ready[][] = []
  if (o.chunkBeforeRender) {
    // `ready` is in listing order, so each chunk's items are next to each other
    for (let i = 0; i < ready.length; ) {
      let j = i
      while (j < ready.length && ready[j]!.chunk === ready[i]!.chunk) j++
      batches.push(ready.slice(i, j))
      i = j
    }
  } else for (let i = 0; i < ready.length; i += size) batches.push(ready.slice(i, i + size))
  const taken = new Set<number>()
  const finished = new Set<number>()
  let capped = false
  let done = 0
  const report = (): void => o.progress?.emit({ kind: 'count', label: o.progress.label, done, total: ready.length })
  const userMessage = spec.userMessage?.bind(spec) ?? ((texts: string[]) => texts.join('\n\n=====\n\n'))

  /** Writes what the model said about one batch; returns the ids that got a usable entry. */
  async function record(batch: Ready[], entries: E[]): Promise<Set<string>> {
    const byId = new Map(batch.map((b) => [b.id, b]))
    const answered = new Set<string>()
    for (const entry of entries) {
      const named = spec.entryId(entry)
      const sent = (spec.readId ? byId.get(spec.readId(named)) : undefined) ?? byId.get(named)
      if (!sent || answered.has(sent.id)) continue
      const id = sent.id
      const made = spec.toRecord(entry, sent.item)
      if (made === null) continue
      if (made !== undefined) {
        // A person's decision made while the call was in flight wins.
        if ((await o.store.get(id))?.pinned) {
          out.skipped.push({ id, reason: 'pinned' })
        } else {
          await o.store.put(id, made, sent.basis)
          out.written.push({ id, record: made })
        }
      }
      answered.add(id)
    }
    return answered
  }

  if (ready.length > 0) report()
  const run = await mapList(
    batches,
    {
      concurrency: o.concurrency ?? 1,
      onItemError: 'throw', // only a store or callback failure gets here
      shouldStop: () => capped || (o.shouldStop?.() ?? false),
      ...(o.signal ? { signal: o.signal } : {}),
      ...(o.budget ? { budget: { budget: o.budget } } : {}),
    },
    async (batch, index) => {
      taken.add(index)
      const ids = [...new Set(batch.map((b) => b.id))]
      let answer: string | undefined
      let error: JudgeError | undefined
      try {
        const user = userMessage(batch.map((b) => b.text))
        answer = await (o.signal ? o.ask(spec.system, user, { signal: o.signal }) : o.ask(spec.system, user))
      } catch (thrown) {
        if (o.signal?.aborted) return
        out.failedCalls++
        const message = thrown instanceof Error ? thrown.message : String(thrown)
        error = { kind: thrown instanceof SpendCapReachedError ? 'spend_cap' : 'call_failed', message }
        out.firstError ??= error
        if (thrown instanceof SpendCapReachedError) {
          capped = true
          finished.add(index)
          out.notAsked.push(...ids)
          return
        }
      }
      // After a hard stop nothing more is written.
      if (o.signal?.aborted) return
      let answered = new Set<string>()
      if (answer === undefined) {
        out.failed.push(...ids)
      } else {
        const entries = readBatchEntries(answer, spec.listKey, spec.entry)
        if (entries.length === 0) {
          out.failedCalls++
          error = { kind: 'unreadable', message: 'The answer held no entry that could be read' }
          out.firstError ??= error
        }
        answered = await record(batch, entries)
        out.unanswered.push(...ids.filter((id) => !answered.has(id)))
      }
      finished.add(index)
      done += batch.length
      report()
      o.onBatch?.({ ids, items: batch.map((b) => b.item), failed: answer === undefined, answered: [...answered], ...(error ? { error } : {}) }, { done, total: ready.length })
    },
  )

  batches.forEach((batch, index) => {
    if (finished.has(index)) return
    const ids = batch.map((b) => b.id)
    ;(taken.has(index) ? out.unanswered : out.notAsked).push(...ids)
  })
  if (capped) out.status = 'spend_cap'
  else if (o.signal?.aborted && out.unanswered.length + out.notAsked.length > 0 && finished.size < batches.length) out.status = 'aborted'
  else out.status = run.status
  return out
}

/**
 * `judgeBatch` over any `ItemSource`: the source's items (all pages, at most `maxPages`, default 100) are judged as `judgeBatch` judges a
 * list. A folder of documents is one source (`documentItemSource`), a mailbox another (`mailThreadSource`). The source decides what it lists;
 * what a model is shown is still the spec's `render`.
 */
export async function judgeBatchFrom<I, E, R>(
  source: ItemSource<I>,
  spec: JudgeSpec<I, E, R>,
  o: JudgeOptions<I, R> & { since?: string; maxPages?: number },
): Promise<JudgeResult<R>> {
  const items: I[] = []
  let pageToken: string | undefined
  for (let i = 0; i < (o.maxPages ?? 100); i++) {
    const page = await source.list({ ...(pageToken ? { pageToken } : {}), ...(o.since ? { since: o.since } : {}) })
    items.push(...page.items)
    if (!page.nextPageToken) break
    pageToken = page.nextPageToken
  }
  return judgeBatch(items, spec, o)
}

/** Records for one process: nothing is remembered after it ends, so there is nothing to resume. */
export function memoryRecordStore<R>(): RecordStore<R> {
  const records = new Map<string, StoredRecord<R>>()
  return {
    async get(id) {
      const found = records.get(id)
      return found && structuredClone(found)
    },
    async put(id, record, basis) {
      records.set(id, structuredClone({ record, ...(basis !== undefined ? { basis } : {}) }))
    },
  }
}

/** Records over any MemoryAdapter, so a later run resumes. `pinned` reads a person's decision off the record. */
export function adapterRecordStore<R>(adapter: MemoryAdapter, prefix: string, opts: { pinned?: (record: R) => boolean } = {}): RecordStore<R> {
  return {
    async get(id) {
      const raw = (await adapter.get(`${prefix}${id}`)) as { record?: R; basis?: unknown } | null | undefined
      if (!raw || typeof raw !== 'object' || raw.record === undefined) return undefined
      const record = structuredClone(raw.record)
      return {
        record,
        ...(typeof raw.basis === 'string' ? { basis: raw.basis } : {}),
        ...(opts.pinned?.(record) ? { pinned: true } : {}),
      }
    },
    async put(id, record, basis) {
      await adapter.set(`${prefix}${id}`, structuredClone({ record, ...(basis !== undefined ? { basis } : {}) }), 'overwrite')
    },
  }
}
