// Memories: claims worked out from the record, each with its evidence and history.
import type { ForeignMemory, ImportReport } from './imports.js'
import type { Indexed } from './index-sync.js'
import { at } from './entry.js'
import { applies, FACETS, mayBothApply, situation, written } from './conditions.js'
import { aboutTopic, compare, extract, readAnswer, settle, type Claim } from './judge.js'
import { leastTrusted, sensitiveHeld, statusFor, strengthOf, usableWhileWaiting } from './rules.js'
import { REDACTED, screenText, type Redact } from './screen.js'
import type { Doc, RecordStore } from './store.js'
import { words } from './text.js'
import { MemoryError } from './errors.js'
import type { Change, ChangeReason, Condition, Embedder, Id, Iso, Memory, MemoryPolicy, Model, SaidBy, Scope, StatedFact, Statement, TimelineEntry } from './types.js'

const ALL = 1_000_000
const CONTEXT_ENTRIES = 6
/** How much of a conversation is looked at when it ends. */
const SETTLE_ENTRIES = 200
const SETTLE_CHARS = 600
const FORGOTTEN_PER_CALL = 200
const CANDIDATES = 10
const SHOWN_STATEMENTS = 5

export interface Recalled {
  memory: Memory
  confirmed: boolean
  score: number
  /** A claim that cannot be true together with this one. */
  conflictsWith?: string
}

/** Whether a caller acting as an agent may be shown the memory: its own, or one of no agent. */
export function shownTo(m: Memory, scope: Scope): boolean {
  return scope.agentId === undefined || m.scope.agentId === undefined || m.scope.agentId === scope.agentId
}

export interface MemoriesPorts {
  store: RecordStore
  model?: Model
  embedder?: Embedder
  redact?: Redact
  policy: MemoryPolicy
  modelCallsPerDay?: number
  now(): Date
  newId(): Id
  onError?: (error: unknown) => void
  /** Another framework used as one more way of searching (governed mode). */
  index?: Indexed
}

interface EntryOptions {
  asIs?: boolean
  metadata?: Record<string, unknown>
  until?: string
}

/** Metadata the library itself writes: a host cannot set these. */
const OWN_METADATA = ['importedFrom', 'importedAt', 'importedId', 'replacedBy', 'disputes', 'disputedBy', 'asked']

interface Forgotten {
  claim: string
  /** The entries hidden with it, shown again if the forgetting is undone. */
  hidden?: Id[]
}

interface State {
  /** The last entry of the conversation the model has read. */
  read?: number
  /** How many pieces it was read in, and how far it had been read when it was last settled. */
  batches?: number
  settled?: number
  /** Numbers changes. */
  changes?: number
}

// The subject and attribute are searched with the claim, so that asking about a person or thing finds all about it.
const memoryDoc = (m: Memory): Doc => ({ collection: 'memory', id: m.id, a: m.pinned || m.limit ? `${m.status}!` : m.status, b: m.about?.subject, text: [m.memory, m.about?.subject === 'user' ? '' : m.about?.subject, m.about?.attribute].filter(Boolean).join(' '), data: m })
const statementDoc = (s: Statement): Doc => ({ collection: 'statement', id: s.id, a: s.memoryId, b: s.ref.entryId, data: s })
const changeDoc = (c: Change): Doc => ({ collection: 'change', id: String(c.seq).padStart(12, '0'), a: c.memoryId, b: String(c.group), data: c })

/** What one step changes, written in one commit. */
class Batch {
  private readonly memories = new Map<Id, { before?: Memory; after?: Memory; reason: ChangeReason }>()
  readonly puts: Doc[] = []
  readonly removes: Pick<Doc, 'collection' | 'id'>[] = []
  readonly statements: Statement[] = []

  set(before: Memory | undefined, after: Memory | undefined, reason: ChangeReason): void {
    const id = (after ?? before)!.id
    const earlier = this.memories.get(id)
    this.memories.set(id, { before: earlier ? earlier.before : before, after, reason })
  }

  current(memory: Memory): Memory {
    return this.memories.get(memory.id)?.after ?? memory
  }

  get changed(): [Id, { before?: Memory; after?: Memory; reason: ChangeReason }][] {
    return [...this.memories]
  }
}

function canOverlap(m: Memory, claim: Claim, conditions: string[]): boolean {
  if (!mayBothApply(m.appliesWhen, conditions)) return false
  const day = (d?: string): string | undefined => d?.slice(0, 10)
  const ends = day(m.valid?.to)
  const starts = day(m.valid?.from)
  return !(ends && claim.validFrom && ends < day(claim.validFrom)!) && !(starts && claim.validTo && day(claim.validTo)! < starts)
}

/** Whether the claim holds somewhere in the asked span: by its own dates, or else by when it was learned. */
function holdsBetween(m: Memory, since?: Iso, until?: Iso): boolean {
  const from = m.valid?.from ?? m.createdAt
  return !(until && from.slice(0, 10) > until.slice(0, 10)) && !(since && m.valid?.to && m.valid.to.slice(0, 10) < since.slice(0, 10))
}

/** Standing limits included whatever they rank. Past this many they compete like any other memory. */
const ALWAYS_LIMITS = 10

/** Of the ranked places, at most a third go to claims that are not the user's own words; pinned ones are always kept. */
function capOthers(limit: number): (r: { memory: Memory; score: number }) => boolean {
  let others = 0
  let taken = 0
  let limits = 0
  return ({ memory, score }) => {
    if (memory.pinned) return true
    if (memory.limit && memory.origin === 'user') {
      if (limits < ALWAYS_LIMITS) {
        limits++
        return true
      }
      // Past the cap one is there only if the request matched it.
      if (score === 0) return false
    }
    if (taken >= limit) return false
    if (memory.origin !== 'user' && others >= Math.max(1, Math.floor(limit / 3))) return false
    if (memory.origin !== 'user') others++
    taken++
    return true
  }
}

export class Memories {
  private readonly queue = new Map<string, Promise<unknown>>()

  constructor(private readonly p: MemoriesPorts) {}

  /** Model calls made for this user today. */
  async modelCalls(userId: string): Promise<number> {
    return ((await this.p.store.doc(userId, 'state', `calls:${this.iso().slice(0, 10)}`))?.data as { calls: number } | undefined)?.calls ?? 0
  }

  private async countCall(userId: string): Promise<void> {
    const calls = (await this.modelCalls(userId)) + 1
    await this.p.store.commit(userId, [{ collection: 'state', id: `calls:${this.iso().slice(0, 10)}`, data: { calls } }])
  }

  /** One writer per user at a time, in this process. */
  locked<T>(userId: string, task: () => Promise<T>): Promise<T> {
    const next = (this.queue.get(userId) ?? Promise.resolve()).then(task, task)
    this.queue.set(userId, next.catch(() => undefined))
    return next
  }

  private iso(): Iso {
    return this.p.now().toISOString()
  }

  /** In id order, so that a page never reads more than it returns plus what it filters out. */
  async page(userId: string, o: { status?: readonly Memory['status'][]; limit?: number; cursor?: string }): Promise<{ results: Memory[]; cursor?: string }> {
    const limit = Math.min(Math.max(1, Math.floor(o.limit ?? 100)), 1000)
    const results: Memory[] = []
    let after = o.cursor
    for (;;) {
      const docs = await this.p.store.docs(userId, 'memory', { after, limit: limit + 1 })
      for (const d of docs) {
        const memory = d.data as Memory
        if (o.status && !o.status.includes(memory.status)) continue
        if (results.length === limit) return { results, cursor: results.at(-1)!.id }
        results.push(memory)
      }
      if (docs.length <= limit) return { results }
      after = docs.at(-1)!.id
    }
  }

  async get(userId: string, id: Id): Promise<Memory | undefined> {
    return (await this.p.store.doc(userId, 'memory', id))?.data as Memory | undefined
  }

  private async must(userId: string, id: Id): Promise<Memory> {
    const found = await this.get(userId, id)
    if (!found) throw new MemoryError('NotFound', `no memory ${id}`)
    return found
  }

  async statements(userId: string, memoryId: Id): Promise<Statement[]> {
    const docs = await this.p.store.docs(userId, 'statement', { a: memoryId, limit: ALL })
    return docs.map((d) => d.data as Statement).sort((a, b) => (a.saidAt < b.saidAt ? -1 : a.saidAt > b.saidAt ? 1 : a.ref.seq - b.ref.seq))
  }

  /** A page of memories with their evidence. */
  async exportPage(userId: string, o: { limit?: number; cursor?: string }): Promise<{ memories: Memory[]; statements: Statement[]; cursor?: string }> {
    const { results, cursor } = await this.page(userId, o)
    const statements = (await Promise.all(results.map((m) => this.statements(userId, m.id)))).flat()
    return { memories: results, statements, ...(cursor !== undefined && { cursor }) }
  }

  /** Brings in exported memories and their evidence. One already there is left as it is. Returns how many were new. */
  importAll(userId: string, memories: Memory[], statements: Statement[]): Promise<number> {
    return this.locked(userId, async () => {
      const forgotten = new Set(await this.forgottenClaims(userId))
      const batch = new Batch()
      const added = new Set<Id>()
      for (const m of memories) {
        const text = screenText(m.memory, this.p.redact)
        if (!text || forgotten.has(text) || (await this.get(userId, m.id))) continue
        batch.set(undefined, { ...m, memory: text, scope: { ...m.scope, userId } }, 'added')
        added.add(m.id)
      }
      batch.statements.push(...statements.filter((s) => added.has(s.memoryId)))
      await this.write(userId, batch, 'host')
      return added.size
    })
  }

  /**
   * Memories from another framework. Each has one piece of evidence saying only that it was imported: no words or history
   * come with it, so it is usable but unconfirmed. Screening and the forgotten list apply.
   */
  importForeign(userId: string, items: ForeignMemory[], from: string, dryRun: boolean): Promise<Omit<ImportReport, 'truncated'>> {
    return this.locked(userId, async () => {
      const forgotten = new Set(await this.forgottenClaims(userId))
      const batch = new Batch()
      const added: ImportReport['added'] = []
      const taken = new Set<Id>()
      let skipped = 0
      let blocked = 0
      const now = this.iso()
      for (const item of items) {
        const id = `${from}-${item.id}`
        if (taken.has(id) || (await this.get(userId, id))) {
          skipped++
          continue
        }
        const text = screenText(item.memory, this.p.redact)
        if (!text || forgotten.has(text)) {
          blocked++
          continue
        }
        taken.add(id)
        added.push({ id, memory: text })
        const createdAt = item.createdAt ?? now
        batch.set(undefined, {
          id, memory: text, appliesWhen: [], status: 'active', strength: 'possible', lifetime: 'lasting', origin: 'user', how: 'inferred',
          scope: { userId }, createdAt, updatedAt: item.updatedAt ?? createdAt,
          metadata: { ...item.metadata, importedFrom: from, importedAt: now, importedId: item.id },
        }, 'added')
        batch.statements.push({
          id: `${id}-source`, memoryId: id, saidBy: 'user', how: 'inferred', stance: 'asserted', effect: 'supports',
          ref: { conversationId: `${from} import`, seq: 0, entryId: `${id}-not-recorded` }, confidence: 'weak', saidAt: createdAt, recordedAt: now,
        })
      }
      if (!dryRun) await this.write(userId, batch, 'host')
      return { added, skipped, blocked }
    })
  }

  /** Every memory that came from one import source, whatever its status now. */
  async imported(userId: string, from: string): Promise<Memory[]> {
    const found: Memory[] = []
    let cursor: string | undefined
    do {
      const page = await this.page(userId, { limit: 1000, cursor })
      found.push(...page.results.filter((m) => m.metadata?.importedFrom === from))
      cursor = page.cursor
    } while (cursor)
    return found
  }

  /** What the host asked for about particular messages, kept until they are read. */
  async noteOptions(userId: string, entries: readonly TimelineEntry[], o: EntryOptions): Promise<void> {
    const metadata = o.metadata && Object.fromEntries(Object.entries(o.metadata).filter(([k]) => !OWN_METADATA.includes(k)))
    const data: EntryOptions = { ...(o.asIs && { asIs: true }), ...(metadata && { metadata }), ...(o.until !== undefined && { until: o.until }) }
    if (Object.keys(data).length === 0 || entries.length === 0) return
    await this.p.store.commit(userId, entries.map((e) => ({ collection: 'state' as const, id: `opts:${e.id}`, data })))
  }

  private async optionsOf(userId: string, entryId: Id): Promise<EntryOptions> {
    return ((await this.p.store.doc(userId, 'state', `opts:${entryId}`))?.data as EntryOptions | undefined) ?? {}
  }

  /** The options of the messages a claim rests on, together. */
  private async asked(userId: string, evidence: readonly TimelineEntry[]): Promise<Omit<EntryOptions, 'asIs'>> {
    const all = await Promise.all(evidence.map((e) => this.optionsOf(userId, e.id)))
    const metadata = all.some((o) => o.metadata) ? Object.assign({}, ...all.map((o) => o.metadata)) as Record<string, unknown> : undefined
    const until = all.flatMap((o) => (o.until !== undefined ? [o.until] : [])).sort()[0]
    return { ...(metadata && { metadata }), ...(until !== undefined && { until }) }
  }

  /** The memories resting on a record entry. */
  async restingOn(userId: string, entryId: Id): Promise<Memory[]> {
    const docs = await this.p.store.docs(userId, 'statement', { b: entryId, limit: ALL })
    const found = await Promise.all(docs.map((d) => this.get(userId, (d.data as Statement).memoryId)))
    return found.filter((m): m is Memory => !!m)
  }

  async history(userId: string, memoryId: Id): Promise<Change[]> {
    return (await this.p.store.docs(userId, 'change', { a: memoryId, limit: ALL })).map((d) => d.data as Change)
  }

  /** The newest changes across all memories, oldest of them first. */
  async changes(userId: string, limit: number): Promise<Change[]> {
    const last = (await this.state(userId, 'changes')).changes ?? 0
    const after = last > limit ? String(last - limit).padStart(12, '0') : undefined
    return (await this.p.store.docs(userId, 'change', { after, limit })).map((d) => d.data as Change)
  }

  /** Things to treat as forgotten that never were memories here, such as a forgotten list brought from elsewhere. */
  neverLearn(userId: string, claims: string[]): Promise<void> {
    return this.locked(userId, async () => {
      const known = new Set(await this.forgottenClaims(userId))
      const fresh = [...new Set(claims.map((c) => screenText(c, this.p.redact)))].filter((c) => c && !known.has(c))
      if (fresh.length === 0) return
      await this.p.store.commit(userId, fresh.map((claim) => ({ collection: 'forgotten' as const, id: this.p.newId(), data: { claim, hidden: [] } satisfies Forgotten })))
    })
  }

  private async state(userId: string, id: string): Promise<State> {
    return ((await this.p.store.doc(userId, 'state', id))?.data as State | undefined) ?? {}
  }

  private async write(userId: string, batch: Batch, by: Change['by']): Promise<void> {
    let seq = (await this.state(userId, 'changes')).changes ?? 0
    const group = seq + 1
    const changed = batch.changed
    for (const [memoryId, { before, after, reason }] of changed) {
      if (after) batch.puts.push(memoryDoc(after))
      else batch.removes.push({ collection: 'memory', id: memoryId })
      batch.puts.push(changeDoc({ seq: ++seq, group, at: this.iso(), by, memoryId, reason, ...(before && { before }), ...(after && { after }) }))
    }
    batch.puts.push(...batch.statements.map(statementDoc), { collection: 'state', id: 'changes', data: { changes: seq } })
    if (batch.puts.length === 1 && batch.removes.length === 0) return
    await this.p.store.commit(userId, batch.puts, batch.removes)
    await this.p.index?.sync(userId, changed.map(([id]) => id))
    // Vectors are an index: a failure here loses no memory.
    const reworded = changed.flatMap(([, c]) => (c.after && c.after.memory !== c.before?.memory ? [c.after] : []))
    await this.embedMemories(userId, reworded)
  }

  private async embedMemories(userId: string, memories: Memory[]): Promise<void> {
    const { embedder } = this.p
    if (!embedder || memories.length === 0) return
    try {
      const vectors = await embedder.embed(memories.map((m) => m.memory))
      for (const [i, m] of memories.entries()) await this.p.store.putDocVector(userId, 'memory', m.id, embedder.model, vectors[i]!)
    } catch (error) {
      this.p.onError?.(error)
    }
  }

  /** Memories likely to bear on a claim: same subject, shared words, near in meaning. */
  private async candidates(userId: string, claim: Claim): Promise<Memory[]> {
    const found = new Map<Id, Memory>()
    const add = (docs: Doc[]): void => docs.forEach((d) => found.set(d.id, d.data as Memory))
    add(await this.p.store.docs(userId, 'memory', { b: claim.subject, limit: 100 }))
    add((await this.p.store.matchDocs(userId, 'memory', words(claim.claim), CANDIDATES)).map((r) => r.doc))
    if (this.p.embedder) {
      try {
        const [vector] = await this.p.embedder.embed([claim.claim])
        add((await this.p.store.nearestDocs(userId, 'memory', this.p.embedder.model, vector!, CANDIDATES)).map((r) => r.doc))
      } catch (error) {
        this.p.onError?.(error)
      }
    }
    return [...found.values()]
  }

  /**
   * Reads what is new in one conversation and brings the memories up to date. Without `force`, only once a batch has
   * built up. An unusable answer stores nothing and leaves the messages to be read again.
   */
  process(scope: Scope & { runId: string }, o: { force?: boolean; project?: string } = {}): Promise<Memory[]> {
    const { userId, runId } = scope
    const model = this.p.model
    if (!model) return Promise.resolve([])
    return this.locked(userId, async () => {
      const key = `read:${runId}`
      const read = (await this.state(userId, key)).read ?? 0
      const after = { at: '', conversationId: runId, seq: Math.max(0, read - CONTEXT_ENTRIES) }
      const entries = await this.p.store.query({ userId, conversationId: runId, after, limit: ALL })
      const fresh = entries.filter((e) => e.seq > read)
      // Messages kept word for word are already memories: they are context here, never read for claims again.
      const asIs = new Set((await Promise.all(fresh.map(async (e) => ((await this.optionsOf(userId, e.id)).asIs ? e.id : undefined)))).filter(Boolean))
      const unread = fresh.filter((e) => !asIs.has(e.id))
      const messages = unread.filter((e) => e.kind === 'message').length
      if (fresh.length > 0 && unread.length === 0) await this.p.store.commit(userId, [{ collection: 'state', id: key, data: { read: fresh.at(-1)!.seq } }])
      if (unread.length === 0 || (!o.force && messages < (this.p.policy.batchSize ?? 10))) return []
      // Over the day's limit the messages stay unread until it allows.
      if (this.p.modelCallsPerDay !== undefined && (await this.modelCalls(userId)) >= this.p.modelCallsPerDay) return []
      await this.countCall(userId)

      const shown = entries
      const answer = await extract(model, {
        today: this.iso().slice(0, 10),
        project: o.project ?? null,
        knownConditions: await this.knownConditions(userId),
        entries: shown.map((e) => ({
          number: e.seq,
          new: e.seq > read && !asIs.has(e.id),
          said: at(e).slice(0, 10),
          who: e.kind === 'action' ? `action (${e.outcome}, ${e.observedBy})` : e.role,
          text: e.kind === 'action' ? `${e.summary} ${e.result ?? ''}` : e.text,
        })),
      })
      await this.redactEntries(userId, fresh, answer.redact)
      const bySeq = new Map(shown.map((e) => [e.seq, e]))
      const claims = answer.claims.flatMap((claim) => {
        const evidence = claim.from.flatMap((n) => {
          const e = bySeq.get(n)
          // Only the user's words, tool results and actions that happened are evidence.
          return e && (e.kind === 'action' ? e.outcome === 'succeeded' && e.observedBy === 'runtime' : e.role !== 'assistant') ? [e] : []
        })
        const found = answer.redact.map((r) => r.text)
        const clean = (s: string): string => found.reduce((out, secret) => out.split(secret).join(REDACTED), s)
        const text = clean(screenText(claim.claim, this.p.redact))
        const kept = !['hypothetical', 'question', 'quoting'].includes(claim.stance)
        const never = claim.sensitive && this.p.policy.sensitive === 'never'
        return text && kept && !never && evidence.length > 0 && evidence.some((e) => e.seq > read && !asIs.has(e.id)) ? [{ claim: { ...claim, claim: text, ...(claim.quote && { quote: clean(claim.quote) }) }, evidence }] : []
      })
      const result = await this.absorb(scope, claims, o.project)
      // Replies and other messages that repeat something forgotten are kept out of search too.
      await this.p.store.hide(userId, await this.stating(fresh, await this.forgottenClaims(userId)), true)
      const batches = (await this.state(userId, key)).batches ?? 0
      await this.p.store.commit(userId, [{ collection: 'state', id: key, data: { read: fresh.at(-1)!.seq, batches: batches + 1 } }])
      return result
    })
  }

  /**
   * At the end of a conversation read in several pieces, the whole of it is looked at once: what only made sense without
   * the rest is withdrawn. Only memories that rest on this conversation alone and that the person has not confirmed.
   */
  settle(scope: Scope & { runId: string }): Promise<void> {
    const { userId, runId } = scope
    const model = this.p.model
    if (!model) return Promise.resolve()
    return this.locked(userId, async () => {
      const key = `read:${runId}`
      const state = await this.state(userId, key)
      if ((state.batches ?? 0) < 2 || (state.settled ?? 0) >= (state.read ?? 0)) return
      if (this.p.modelCallsPerDay !== undefined && (await this.modelCalls(userId)) >= this.p.modelCallsPerDay) return
      const entries = (await this.p.store.query({ userId, conversationId: runId, limit: ALL })).slice(-SETTLE_ENTRIES)
      const resting = new Map<Id, Memory>()
      for (const e of entries) for (const m of await this.restingOn(userId, e.id)) resting.set(m.id, m)
      const open: Memory[] = []
      for (const m of resting.values()) {
        if (!['active', 'waiting', 'disputed'].includes(m.status)) continue
        if ((await this.statements(userId, m.id)).some((s) => s.ref.conversationId !== runId)) continue
        if ((await this.history(userId, m.id)).some((c) => c.reason === 'confirmed' || c.reason === 'updated')) continue
        open.push(m)
      }
      if (open.length > 0) {
        await this.countCall(userId)
        const said = entries.map((e) => ({ who: e.kind === 'action' ? 'action' : e.role, text: (e.kind === 'action' ? e.summary : e.text).slice(0, SETTLE_CHARS) }))
        const withdraw = new Set(await settle(model, said, open.map((m) => ({ id: m.id, text: m.memory }))))
        const batch = new Batch()
        for (const m of open) if (withdraw.has(m.id)) batch.set(m, { ...m, status: 'rejected', updatedAt: this.iso() }, 'retracted')
        await this.write(userId, batch, 'model')
      }
      await this.p.store.commit(userId, [{ collection: 'state', id: key, data: { ...state, settled: state.read } }])
    })
  }

  /** Takes out of the record what the model found that the fixed formats missed. */
  private async redactEntries(userId: string, fresh: TimelineEntry[], redact: { entry: number; text: string }[]): Promise<void> {
    const changed = new Map<Id, TimelineEntry>()
    for (const { entry, text } of redact) {
      const found = fresh.find((e) => e.seq === entry)
      if (!found) continue
      const current = changed.get(found.id) ?? found
      const clean = (s: string): string => s.split(text).join(REDACTED)
      changed.set(
        found.id,
        current.kind === 'message' ? { ...current, text: clean(current.text) } : { ...current, summary: clean(current.summary), ...(current.result !== undefined && { result: clean(current.result) }), args: undefined },
      )
    }
    if (changed.size === 0) return
    await this.p.store.restore([...changed.values()], { replace: true })
  }

  private statement(memoryId: Id, claim: Claim, evidence: TimelineEntry[], effect: Statement['effect']): Statement {
    const main = evidence.at(-1)!
    const saidBy = evidence.map((e): SaidBy => (e.kind === 'action' || e.role === 'tool' ? 'tool' : e.role === 'assistant' ? 'agent' : 'user')).reduce(leastTrusted)
    const text = main.kind === 'message' ? main.text : main.summary
    return {
      id: this.p.newId(),
      memoryId,
      saidBy,
      how: claim.how,
      stance: claim.stance,
      effect,
      ref: { conversationId: main.conversationId, seq: main.seq, entryId: main.id },
      ...(claim.quote && text.includes(claim.quote) && { quote: claim.quote }),
      confidence: claim.direct ? 'direct' : 'weak',
      ...(claim.echo && { echo: true }),
      saidAt: at(main),
      recordedAt: this.iso(),
    }
  }

  private async forgottenClaims(userId: string): Promise<string[]> {
    return (await this.p.store.docs(userId, 'forgotten', { limit: ALL })).map((d) => (d.data as Forgotten).claim)
  }

  /**
   * The record entries that state something forgotten, so that search cannot bring it back. Judged by the model; without
   * one, or without a usable answer, all of them are taken to.
   */
  private async stating(entries: TimelineEntry[], forgotten: string[]): Promise<Id[]> {
    if (entries.length === 0 || forgotten.length === 0) return []
    const model = this.p.model
    if (!model) return entries.map((e) => e.id)
    const claims = entries.map((e, index) => ({ index, text: e.kind === 'message' ? e.text : `${e.summary} ${e.result ?? ''}` }))
    const found = new Set<Id>()
    try {
      for (let from = 0; from < forgotten.length; from += FORGOTTEN_PER_CALL) {
        const verdicts = await compare(model, { claims, remembered: [], forgotten: forgotten.slice(from, from + FORGOTTEN_PER_CALL) }, claims.length)
        for (const v of verdicts) if (v.forgotten && entries[v.index]) found.add(entries[v.index]!.id)
      }
    } catch (error) {
      this.p.onError?.(error)
      return entries.map((e) => e.id)
    }
    return [...found]
  }

  /** Entries anywhere in the record that may restate a claim. */
  private async like(userId: string, claim: string): Promise<TimelineEntry[]> {
    const found = new Map<Id, TimelineEntry>()
    const add = (ranked: { entry: TimelineEntry }[]): void => ranked.forEach((r) => found.set(r.entry.id, r.entry))
    add(await this.p.store.matchWords({ userId }, words(claim), 50))
    if (this.p.embedder) {
      try {
        const [vector] = await this.p.embedder.embed([claim])
        add(await this.p.store.nearest({ userId }, this.p.embedder.model, vector!, 50))
      } catch (error) {
        this.p.onError?.(error)
      }
    }
    return [...found.values()]
  }

  /** A remembered claim as the comparison sees it: with what was said for and against it, oldest first. */
  private async withEvidence(userId: string, m: Memory): Promise<Record<string, unknown>> {
    const said = (await this.statements(userId, m.id)).slice(-SHOWN_STATEMENTS)
    return {
      id: m.id,
      text: m.memory,
      status: m.status,
      ...(m.appliesWhen.length > 0 && { onlyIn: m.appliesWhen }),
      ...(m.valid?.from && { validFrom: m.valid.from }),
      ...(m.valid?.to && { validTo: m.valid.to }),
      said: said.map((s) => ({ at: s.saidAt, effect: s.effect, stance: s.stance, ...(s.quote && { words: s.quote }) })),
    }
  }

  private async knownConditions(userId: string): Promise<string[]> {
    return ((await this.p.store.doc(userId, 'state', 'conditions'))?.data as { names: string[] } | undefined)?.names ?? []
  }

  private conditionsOf(claim: Claim, project?: string): string[] {
    const stated = (claim.conditions ?? []).filter((c) => (FACETS as readonly string[]).includes(c?.facet) && c.name?.trim())
    return [...(claim.projectOnly && project ? [project] : []), ...stated.map((c) => written({ facet: c.facet, name: screenText(c.name, this.p.redact) }))]
  }

  /** Compares claims with what is remembered and applies the outcome, all in one commit. */
  private async absorb(scope: Scope, claims: { claim: Claim; evidence: TimelineEntry[] }[], project?: string): Promise<Memory[]> {
    const { userId } = scope
    if (claims.length === 0) return []
    const forgotten = await this.forgottenClaims(userId)
    const remembered = new Map<Id, Memory>()
    for (const { claim } of claims) for (const m of await this.candidates(userId, claim)) remembered.set(m.id, m)

    // The forgotten list is never cut: it is checked a part at a time.
    const verdicts = new Map<number, { forgotten: boolean; id?: string; relation: string }>()
    if (!this.p.model) {
      // Facts the host states need no model to be stored. Nothing can be compared by meaning, so only the same words are
      // recognised as the same claim or as a forgotten one.
      const key = (text: string): string => words(text).join(' ')
      const gone = new Set(forgotten.map(key))
      for (const [index, { claim }] of claims.entries()) {
        const same = [...remembered.values()].find((m) => key(m.memory) === key(claim.claim))
        verdicts.set(index, { forgotten: gone.has(key(claim.claim)), ...(same ? { id: same.id, relation: 'same' } : { relation: 'unrelated' }) })
      }
    } else if (remembered.size > 0 || forgotten.length > 0) {
      for (let from = 0; from === 0 || from < forgotten.length; from += FORGOTTEN_PER_CALL) {
        await this.countCall(userId)
        const answer = await compare(
          this.p.model!,
          {
            claims: claims.map((c, index) => ({
              index,
              text: c.claim.claim,
              saidAt: at(c.evidence.at(-1)!),
              ...(this.conditionsOf(c.claim, project).length > 0 && { onlyIn: this.conditionsOf(c.claim, project) }),
              ...(c.claim.validFrom && { validFrom: c.claim.validFrom }),
              ...(c.claim.validTo && { validTo: c.claim.validTo }),
            })),
            remembered: from === 0 ? await Promise.all([...remembered.values()].map((m) => this.withEvidence(userId, m))) : [],
            forgotten: forgotten.slice(from, from + FORGOTTEN_PER_CALL),
          },
          claims.length,
        )
        for (const v of answer) {
          const before = verdicts.get(v.index)
          verdicts.set(v.index, before ? { ...before, forgotten: before.forgotten || v.forgotten } : v)
        }
      }
    }

    const batch = new Batch()
    const touched = new Set<Id>()
    for (const [index, { claim: extracted, evidence }] of claims.entries()) {
      const verdict = verdicts.get(index)
      // "I no longer have a cat" takes something back and also says what holds now: as a replacement it is a statement.
      const claim = extracted.stance === 'retraction' && verdict?.relation === 'replaces' ? { ...extracted, stance: 'asserted' as const } : extracted
      if (verdict?.forgotten) {
        await this.p.store.hide(userId, evidence.map((e) => e.id), true)
        continue
      }
      const named = verdict?.id ? remembered.get(verdict.id) : undefined
      // Whatever the model says, claims that cannot both apply anywhere or at any time do not unseat each other.
      const apart = (verdict?.relation === 'replaces' || verdict?.relation === 'contradicts') && named && !canOverlap(named, claim, this.conditionsOf(claim, project))
      const other = apart ? undefined : named
      // What an agent says on its own never changes another memory: at most it waits beside it.
      const fromAgent = evidence.every((e) => e.kind === 'message' && e.role === 'assistant')
      const target = other && batch.current(other)
      const relation = target ? verdict!.relation : 'unrelated'
      // A retraction that only contradicts still takes the old claim back.
      if (target && !fromAgent && (relation === 'retracts' || (claim.stance === 'retraction' && relation === 'contradicts'))) {
        batch.statements.push(this.statement(target.id, claim, evidence, 'contradicts'))
        batch.set(target, { ...target, status: 'rejected', updatedAt: this.iso() }, 'retracted')
        touched.add(target.id)
        continue
      }
      if (claim.stance === 'retraction' || (fromAgent && relation === 'retracts')) continue
      if (target && relation === 'same') {
        const statement = this.statement(target.id, claim, evidence, 'supports')
        const earlier = await this.statements(userId, target.id)
        batch.statements.push(statement)
        const strength = strengthOf([...earlier, ...batch.statements.filter((s) => s.memoryId === target.id)])
        // The person's rejection stands, and what is sensitive or gives orders stays held.
        const held = target.instructionLike === true || sensitiveHeld(target, !!claim.remember, this.p.policy)
        const plainly = strengthOf([statement]) === 'established' && !held
        const partnerId = (target.metadata?.replacedBy ?? target.metadata?.disputes) as Id | undefined
        const partner = partnerId ? await this.get(userId, partnerId) : undefined
        let status = target.status
        if (target.status === 'waiting') status = statusFor(strength, claim.how, held, this.p.policy)
        // Said again after it was replaced, or settling a dispute: it holds now.
        if ((target.status === 'replaced' || target.status === 'disputed') && plainly && statement.saidAt >= (earlier.at(-1)?.saidAt ?? '')) status = 'active'
        if (status === 'active' && target.status !== 'active' && partner && partner.status !== 'rejected') {
          const now = batch.current(partner)
          batch.set(now, { ...now, status: 'replaced', updatedAt: this.iso(), metadata: { ...now.metadata, replacedBy: target.id } }, 'replaced')
        }
        const { metadata } = await this.asked(userId, evidence)
        batch.set(target, { ...target, strength, status, updatedAt: this.iso(), ...(metadata && { metadata: { ...target.metadata, ...metadata } }) }, 'supported')
        touched.add(target.id)
        continue
      }

      const id = this.p.newId()
      const statement = this.statement(id, claim, evidence, 'supports')
      batch.statements.push(statement)
      const strength = strengthOf([statement])
      const sensitive = claim.sensitive
      const held = fromAgent || !!claim.instructionLike || sensitiveHeld({ sensitive }, !!claim.remember, this.p.policy)
      let memory: Memory = {
        id,
        memory: claim.claim,
        about: { subject: claim.subject, attribute: claim.attribute },
        appliesWhen: this.conditionsOf(claim, project),
        ...((claim.validFrom || claim.validTo) && { valid: { ...(claim.validFrom && { from: claim.validFrom }), ...(claim.validTo && { to: claim.validTo }) } }),
        status: statusFor(strength, claim.how, held, this.p.policy),
        strength,
        lifetime: claim.lasting ? 'lasting' : 'conversation',
        ...(claim.safety && { pinned: true }),
        ...(claim.limit && { limit: true }),
        ...(sensitive && { sensitive: true }),
        ...(claim.instructionLike && { instructionLike: true }),
        origin: statement.saidBy,
        how: claim.how,
        scope: { userId, ...(scope.agentId !== undefined && { agentId: scope.agentId }), ...(scope.runId !== undefined && { runId: scope.runId }) },
        createdAt: this.iso(),
        updatedAt: this.iso(),
      }
      if (target && fromAgent && relation !== 'unrelated') {
        memory = { ...memory, metadata: { disputes: target.id } }
      } else if (target && (relation === 'replaces' || relation === 'contradicts')) {
        const latest = (await this.statements(userId, target.id)).at(-1)?.saidAt ?? target.updatedAt
        if (statement.saidAt < latest) {
          // Said before what we already hold, but read after it: the old value.
          memory = { ...memory, status: 'replaced' }
        } else if (relation === 'replaces' && memory.status === 'active') {
          batch.set(target, { ...target, status: 'replaced', updatedAt: this.iso(), metadata: { ...target.metadata, replacedBy: id } }, 'replaced')
        } else if (target.status === 'active' && target.strength === 'established' && (memory.status !== 'active' || memory.strength !== 'established')) {
          // A weaker claim does not unseat what the person stated: it waits beside it.
          memory = { ...memory, status: 'waiting', metadata: { disputes: target.id } }
          batch.set(target, { ...target, metadata: { ...target.metadata, disputedBy: id } }, 'disputed')
        } else {
          batch.set(target, { ...target, status: 'disputed', updatedAt: this.iso(), metadata: { ...target.metadata, disputedBy: id } }, 'disputed')
          memory = { ...memory, status: 'disputed', metadata: { disputes: target.id } }
        }
      }
      const asked = await this.asked(userId, evidence)
      if (asked.metadata) memory = { ...memory, metadata: { ...asked.metadata, ...memory.metadata } }
      // A date the host set ends it, unless what was said ends it sooner.
      if (asked.until !== undefined && !(memory.valid?.to && memory.valid.to.slice(0, 10) < asked.until)) memory = { ...memory, valid: { ...memory.valid, to: asked.until } }
      batch.set(undefined, memory, 'added')
      remembered.set(id, memory)
      touched.add(id)
    }
    const names = [...new Set([...(await this.knownConditions(userId)), ...batch.changed.flatMap(([, c]) => c.after?.appliesWhen ?? [])])]
    if (names.length > 0) batch.puts.push({ collection: 'state', id: 'conditions', data: { names: names.slice(-200) } })
    await this.write(userId, batch, 'model')
    const after = await Promise.all([...touched].map((id) => this.get(userId, id)))
    return after.filter((m): m is Memory => !!m)
  }

  /** Facts the host states itself. They are the user's words, so they are established. */
  stated(scope: Scope & { runId: string }, facts: StatedFact[], entry: TimelineEntry, by: 'user' | 'agent' = 'user'): Promise<Memory[]> {
    return this.locked(scope.userId, () =>
      this.absorb(
        scope,
        facts.map((f) => ({
          claim: {
            claim: screenText(f.claim, this.p.redact), subject: f.subject ?? 'user', attribute: f.attribute ?? '', from: [entry.seq],
            how: by === 'agent' ? ('inferred' as const) : ('said' as const),
            stance: 'asserted' as const, direct: true, lasting: true, sensitive: !!f.sensitive, remember: by === 'user', safety: f.pinned, limit: f.limit,
          },
          evidence: [entry],
        })),
      ),
    )
  }

  confirm(userId: string, id: Id): Promise<Memory> {
    return this.locked(userId, async () => {
      const memory = await this.must(userId, id)
      const batch = new Batch()
      const after: Memory = { ...memory, status: 'active', strength: 'established', updatedAt: this.iso() }
      const disputes = memory.metadata?.disputes as Id | undefined
      const other = disputes ? await this.get(userId, disputes) : undefined
      if (other && other.status !== 'rejected') batch.set(other, { ...other, status: 'replaced', updatedAt: this.iso(), metadata: { ...other.metadata, replacedBy: id } }, 'replaced')
      batch.set(memory, after, 'confirmed')
      await this.write(userId, batch, 'user')
      return after
    })
  }

  reject(userId: string, id: Id): Promise<void> {
    return this.locked(userId, async () => {
      const memory = await this.must(userId, id)
      const batch = new Batch()
      batch.set(memory, { ...memory, status: 'rejected', updatedAt: this.iso() }, 'rejected')
      await this.write(userId, batch, 'user')
    })
  }

  update(userId: string, id: Id, patch: Partial<Pick<Memory, 'memory' | 'appliesWhen' | 'valid' | 'metadata'>>): Promise<Memory> {
    return this.locked(userId, async () => {
      const memory = await this.must(userId, id)
      const after: Memory = {
        ...memory,
        ...patch,
        // Where it was imported from stays with it, whatever the caller does to the rest.
        ...(patch.metadata !== undefined && {
          metadata: { ...patch.metadata, ...Object.fromEntries(Object.entries(memory.metadata ?? {}).filter(([k]) => k.startsWith('imported'))) },
        }),
        ...(patch.memory !== undefined && { memory: screenText(patch.memory, this.p.redact), strength: 'established' as const, status: 'active' as const }),
        updatedAt: this.iso(),
      }
      if (!after.memory) throw new MemoryError('Invalid', 'nothing left to remember')
      const batch = new Batch()
      batch.set(memory, after, 'updated')
      await this.write(userId, batch, 'user')
      return after
    })
  }

  /**
   * Forgets a memory: it is not used, not found in the record, and not learned again. With `erase`, its text, evidence,
   * history and the messages it came from are removed, and nothing is kept to recognise it by.
   */
  forget(userId: string, id: Id, erase: boolean): Promise<void> {
    return this.locked(userId, async () => {
      const memory = await this.must(userId, id)
      const statements = await this.statements(userId, id)
      // The messages it came from, and any other that restates it.
      const also = await this.stating(await this.like(userId, memory.memory), [memory.memory])
      const sources = [...new Set([...statements.map((s) => s.ref.entryId), ...also])]
      if (erase) {
        const history = await this.history(userId, id)
        await this.p.store.commit(userId, [], [
          { collection: 'memory', id },
          { collection: 'forgotten', id },
          ...statements.map((s) => ({ collection: 'statement' as const, id: s.id })),
          ...history.map((c) => ({ collection: 'change' as const, id: changeDoc(c).id })),
        ])
        await this.p.store.removeEntries(userId, sources, { erase: true })
        const kept = await this.p.index?.sync(userId, [id])
        if (kept?.length) throw new MemoryError('NotSupported', 'erased here, but the index backend still holds the text')
        return
      }
      const batch = new Batch()
      batch.set(memory, undefined, 'deleted')
      batch.puts.push({ collection: 'forgotten', id, data: { claim: memory.memory, hidden: sources } satisfies Forgotten })
      await this.write(userId, batch, 'user')
      await this.p.store.hide(userId, sources, true)
    })
  }

  /**
   * The memories about a topic. With a model every memory is judged, since a topic need share no word with them; without
   * one, only word matches are found.
   */
  async about(userId: string, topic: string): Promise<Memory[]> {
    const model = this.p.model
    if (!model) return (await this.p.store.matchDocs(userId, 'memory', words(topic), 200)).map((r) => r.doc.data as Memory)
    const found: Memory[] = []
    let cursor: string | undefined
    do {
      const page = await this.page(userId, { limit: FORGOTTEN_PER_CALL, cursor })
      if (page.results.length === 0) break
      await this.countCall(userId)
      const ids = new Set(await aboutTopic(model, topic, page.results.map((m) => ({ id: m.id, text: m.memory }))))
      found.push(...page.results.filter((m) => ids.has(m.id)))
      cursor = page.cursor
    } while (cursor)
    return found
  }

  /**
   * At most one thing worth asking the person about, for the conversation and what is being talked about: a claim that is
   * waiting, disputed or only inferred, that bears on the topic, and that has not been asked before.
   */
  async question(scope: Scope & { runId: string }, topic: string, perConversation: number): Promise<Memory | undefined> {
    const { userId, runId } = scope
    return this.locked(userId, async () => {
      const key = `asked:${runId}`
      const asked = ((await this.p.store.doc(userId, 'state', key))?.data as { asked: number } | undefined)?.asked ?? 0
      if (asked >= perConversation) return undefined
      const near = await this.p.store.matchDocs(userId, 'memory', words(topic), 50)
      const open = near
        .map((r) => r.doc.data as Memory)
        .find(
          (m) =>
            (m.status === 'waiting' || m.status === 'disputed' || (m.status === 'active' && (m.strength === 'likely' || m.strength === 'possible'))) &&
            shownTo(m, scope) && !m.metadata?.asked && !m.instructionLike &&
            // A sensitive guess the person never raised is not brought up.
            !(m.sensitive && m.how === 'inferred'),
        )
      if (!open) return undefined
      await this.p.store.commit(userId, [
        memoryDoc({ ...open, metadata: { ...open.metadata, asked: this.iso() } }),
        { collection: 'state', id: key, data: { asked: asked + 1 } },
      ])
      return open
    })
  }

  /** What the person answered: yes confirms, no rejects, anything else leaves it as it was. */
  async answer(userId: string, id: Id, reply: string): Promise<'yes' | 'no' | 'unclear'> {
    const memory = await this.must(userId, id)
    if (!this.p.model) throw new MemoryError('NotSupported', 'reading an answer needs a model; use confirm or reject')
    await this.countCall(userId)
    const answer = await readAnswer(this.p.model, memory.memory, reply)
    if (answer === 'yes') await this.confirm(userId, id)
    if (answer === 'no') await this.reject(userId, id)
    return answer
  }

  /** Puts back what the change with this number, and the ones made with it, replaced. */
  undo(userId: string, seq: number): Promise<void> {
    return this.locked(userId, async () => {
      const found = (await this.p.store.doc(userId, 'change', String(seq).padStart(12, '0')))?.data as Change | undefined
      if (!found) throw new MemoryError('NotFound', `no change ${seq}`)
      const group = (await this.p.store.docs(userId, 'change', { b: String(found.group), limit: ALL })).map((d) => d.data as Change)
      const batch = new Batch()
      const unhide: Id[] = []
      for (const change of group) {
        const current = await this.get(userId, change.memoryId)
        batch.set(current, change.before, 'undone')
        if (change.reason === 'deleted') {
          const was = (await this.p.store.doc(userId, 'forgotten', change.memoryId))?.data as Forgotten | undefined
          batch.removes.push({ collection: 'forgotten', id: change.memoryId })
          unhide.push(...(was?.hidden ?? []))
        }
      }
      await this.write(userId, batch, 'user')
      await this.p.store.hide(userId, unhide, false)
    })
  }

  /**
   * The memories that bear on the query and may be used now: pinned ones whatever their rank, then matches by words and by
   * meaning. Never everything the user has.
   */
  async recall(scope: Scope, query: string, o: { project?: string; context?: Condition[]; limit: number; threshold?: number; since?: Iso; until?: Iso }): Promise<Recalled[]> {
    const { userId } = scope
    const now = this.p.now()
    const ranked = new Map<Id, { memory: Memory; score: number }>()
    const add = (found: { doc: Doc; score: number }[]): void =>
      found.forEach(({ doc }, rank) => {
        const hit = ranked.get(doc.id) ?? { memory: doc.data as Memory, score: 0 }
        hit.score += 1 / (60 + rank + 1)
        ranked.set(doc.id, hit)
      })
    const pool = Math.max(o.limit * 5, 50)
    add(await this.p.store.matchDocs(userId, 'memory', words(query), pool))
    const { embedder } = this.p
    if (embedder && query.trim()) {
      try {
        const [vector] = await embedder.embed([query])
        const near = await this.p.store.nearestDocs(userId, 'memory', embedder.model, vector!, pool)
        add(near.filter((r) => r.score >= (o.threshold ?? embedder.minSimilarity ?? 0)))
      } catch (error) {
        this.p.onError?.(error)
      }
    }
    if (this.p.index) {
      // Filtered against our records like any other hit, so a failed delete there cannot bring a memory back.
      const ids = await this.p.index.search(userId, query, pool)
      const docs = await Promise.all(ids.map((id) => this.p.store.doc(userId, 'memory', id)))
      add(docs.flatMap((doc) => (doc ? [{ doc, score: 1 }] : [])))
    }
    for (const status of ['active!', 'waiting!']) {
      for (const doc of await this.p.store.docs(userId, 'memory', { a: status, limit: ALL })) {
        if (!ranked.has(doc.id)) ranked.set(doc.id, { memory: doc.data as Memory, score: 0 })
      }
    }
    const here = situation(o.project, o.context)
    const holding = (await Promise.all([...ranked.values()].map(async (r) => ((await applies(r.memory.appliesWhen, here, this.p.embedder)) ? [r] : [])))).flat()
    const found = holding
      .flatMap(({ memory, score }) => {
        const confirmed = this.mayUse(memory, scope, now)
        return confirmed === undefined || !holdsBetween(memory, o.since, o.until) ? [] : [{ memory, confirmed, score }]
      })
      .sort((a, b) => Number(!!b.memory.pinned) - Number(!!a.memory.pinned) || Number(!!b.memory.limit) - Number(!!a.memory.limit) || b.score - a.score)
      .filter(capOthers(o.limit))
    // One step along the links: a hit that something conflicts with says what.
    return Promise.all(
      found.map(async (r) => {
        const otherId = (r.memory.metadata?.disputedBy ?? r.memory.metadata?.disputes) as Id | undefined
        const other = otherId ? await this.get(userId, otherId) : undefined
        const open = other && shownTo(other, scope) && ['waiting', 'disputed', 'active'].includes(other.status) && !other.sensitive && !other.instructionLike
        return open && (r.memory.status !== 'active' || other.status !== 'active') ? { ...r, conflictsWith: other.memory } : r
      }),
    )
  }

  /** Whether the memory may be used here: confirmed or not, or undefined when it may not. */
  private mayUse(memory: Memory, scope: Scope, now: Date): boolean | undefined {
    // A disputed claim is shown as unsettled rather than silently dropped, if it is ordinary and the person's own.
    const disputed = memory.status === 'disputed' && memory.origin === 'user' && !memory.sensitive && !memory.instructionLike && (this.p.policy.useWaiting ?? 'ordinary') === 'ordinary'
    if (memory.status !== 'active' && memory.status !== 'waiting' && !disputed) return undefined
    if (!shownTo(memory, scope)) return undefined
    if (memory.valid?.to && memory.valid.to.slice(0, 10) < now.toISOString().slice(0, 10)) return undefined
    const here = scope.runId !== undefined && memory.scope.runId === scope.runId
    if (memory.lifetime === 'conversation' && !here) return undefined
    if (memory.status === 'active') return memory.strength === 'established'
    if (disputed) return false
    return here || usableWhileWaiting(memory, this.p.policy, now) ? false : undefined
  }

  /** Safety facts that may not be used yet and bear on the moment: to be asked about, not dropped. */
  async toAsk(scope: Scope): Promise<Memory[]> {
    const docs = await this.p.store.docs(scope.userId, 'memory', { a: 'waiting!', limit: ALL })
    return docs.map((d) => d.data as Memory).filter((m) => m.pinned && shownTo(m, scope) && this.mayUse(m, scope, this.p.now()) === undefined && m.lifetime === 'lasting' && !m.instructionLike)
  }

  /** A waiting memory that is used does not expire. */
  async touch(userId: string, used: Memory[]): Promise<void> {
    const waiting = used.filter((m) => m.status === 'waiting')
    if (waiting.length === 0) return
    await this.locked(userId, async () => {
      const current = await Promise.all(waiting.map((m) => this.get(userId, m.id)))
      await this.p.store.commit(userId, current.flatMap((m) => (m ? [memoryDoc({ ...m, lastUsedAt: this.iso() })] : [])))
    })
  }
}
