// Memories: claims worked out from the record, each with its evidence and history.
import { at } from './entry.js'
import { compare, extract, type Claim } from './judge.js'
import { leastTrusted, sensitiveHeld, statusFor, strengthOf, usableWhileWaiting } from './rules.js'
import { REDACTED, screenText, type Redact } from './screen.js'
import type { Doc, RecordStore } from './store.js'
import { words } from './text.js'
import { MemoryError } from './errors.js'
import type { Change, ChangeReason, Embedder, Id, Iso, Memory, MemoryPolicy, Model, SaidBy, Scope, StatedFact, Statement, TimelineEntry } from './types.js'

const ALL = 1_000_000
const CONTEXT_ENTRIES = 6
const FORGOTTEN_PER_CALL = 200
const CANDIDATES = 10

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
}

interface Forgotten {
  claim: string
  /** The entries hidden with it, shown again if the forgetting is undone. */
  hidden?: Id[]
}

interface State {
  /** The last entry of the conversation the model has read. */
  read?: number
  /** Numbers changes. */
  changes?: number
}

const memoryDoc = (m: Memory): Doc => ({ collection: 'memory', id: m.id, a: m.pinned ? `${m.status}!` : m.status, b: m.about?.subject, text: m.memory, data: m })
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

/** Of the ranked places, at most a third go to claims that are not the user's own words; pinned ones are always kept. */
function capOthers(limit: number): (r: { memory: Memory }) => boolean {
  let others = 0
  let taken = 0
  return ({ memory }) => {
    if (memory.pinned) return true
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

  async all(userId: string, status?: readonly Memory['status'][]): Promise<Memory[]> {
    const docs = status
      ? (await Promise.all(status.flatMap((s) => [s, `${s}!`]).map((a) => this.p.store.docs(userId, 'memory', { a, limit: ALL })))).flat()
      : await this.p.store.docs(userId, 'memory', { limit: ALL })
    return docs.map((d) => d.data as Memory)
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

  async exportAll(userId: string): Promise<{ memories: Memory[]; statements: Statement[] }> {
    const statements = (await this.p.store.docs(userId, 'statement', { limit: ALL })).map((d) => d.data as Statement)
    return { memories: await this.all(userId), statements }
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

  /** The memories resting on a record entry. */
  async restingOn(userId: string, entryId: Id): Promise<Memory[]> {
    const docs = await this.p.store.docs(userId, 'statement', { b: entryId, limit: ALL })
    const found = await Promise.all(docs.map((d) => this.get(userId, (d.data as Statement).memoryId)))
    return found.filter((m): m is Memory => !!m)
  }

  async history(userId: string, memoryId: Id): Promise<Change[]> {
    return (await this.p.store.docs(userId, 'change', { a: memoryId, limit: ALL })).map((d) => d.data as Change)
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
      const messages = fresh.filter((e) => e.kind === 'message').length
      if (fresh.length === 0 || (!o.force && messages < (this.p.policy.batchSize ?? 10))) return []
      // Over the day's limit the messages stay unread until it allows.
      if (this.p.modelCallsPerDay !== undefined && (await this.modelCalls(userId)) >= this.p.modelCallsPerDay) return []
      await this.countCall(userId)

      const shown = entries
      const answer = await extract(model, {
        today: this.iso().slice(0, 10),
        project: o.project ?? null,
        entries: shown.map((e) => ({
          number: e.seq,
          new: e.seq > read,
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
        return text && kept && !never && evidence.length > 0 && evidence.some((e) => e.seq > read) ? [{ claim: { ...claim, claim: text, ...(claim.quote && { quote: clean(claim.quote) }) }, evidence }] : []
      })
      const result = await this.absorb(scope, claims, o.project)
      // Replies and other messages that repeat something forgotten are kept out of search too.
      await this.p.store.hide(userId, await this.stating(fresh, await this.forgottenClaims(userId)), true)
      await this.p.store.commit(userId, [{ collection: 'state', id: key, data: { read: fresh.at(-1)!.seq } }])
      return result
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
    const saidBy = evidence.map((e): SaidBy => (e.kind === 'action' || e.role === 'tool' ? 'tool' : 'user')).reduce(leastTrusted)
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

  /** Compares claims with what is remembered and applies the outcome, all in one commit. */
  private async absorb(scope: Scope, claims: { claim: Claim; evidence: TimelineEntry[] }[], project?: string): Promise<Memory[]> {
    const { userId } = scope
    if (claims.length === 0) return []
    const forgotten = await this.forgottenClaims(userId)
    const remembered = new Map<Id, Memory>()
    for (const { claim } of claims) for (const m of await this.candidates(userId, claim)) remembered.set(m.id, m)

    // The forgotten list is never cut: it is checked a part at a time.
    const verdicts = new Map<number, { forgotten: boolean; id?: string; relation: string }>()
    if (remembered.size > 0 || forgotten.length > 0) {
      for (let from = 0; from === 0 || from < forgotten.length; from += FORGOTTEN_PER_CALL) {
        await this.countCall(userId)
        const answer = await compare(
          this.p.model!,
          {
            claims: claims.map((c, index) => ({ index, text: c.claim.claim })),
            remembered: from === 0 ? [...remembered.values()].map((m) => ({ id: m.id, text: m.memory, status: m.status })) : [],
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
    for (const [index, { claim, evidence }] of claims.entries()) {
      const verdict = verdicts.get(index)
      if (verdict?.forgotten) {
        await this.p.store.hide(userId, evidence.map((e) => e.id), true)
        continue
      }
      const other = verdict?.id ? remembered.get(verdict.id) : undefined
      const target = other && batch.current(other)
      const relation = target ? verdict!.relation : 'unrelated'
      if (target && relation === 'retracts') {
        batch.statements.push(this.statement(target.id, claim, evidence, 'contradicts'))
        batch.set(target, { ...target, status: 'rejected', updatedAt: this.iso() }, 'retracted')
        touched.add(target.id)
        continue
      }
      if (claim.stance === 'retraction') continue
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
        batch.set(target, { ...target, strength, status, updatedAt: this.iso() }, 'supported')
        touched.add(target.id)
        continue
      }

      const id = this.p.newId()
      const statement = this.statement(id, claim, evidence, 'supports')
      batch.statements.push(statement)
      const strength = strengthOf([statement])
      const sensitive = claim.sensitive
      const held = !!claim.instructionLike || sensitiveHeld({ sensitive }, !!claim.remember, this.p.policy)
      let memory: Memory = {
        id,
        memory: claim.claim,
        about: { subject: claim.subject, attribute: claim.attribute },
        appliesWhen: claim.projectOnly && project ? [project] : [],
        ...((claim.validFrom || claim.validTo) && { valid: { ...(claim.validFrom && { from: claim.validFrom }), ...(claim.validTo && { to: claim.validTo }) } }),
        status: statusFor(strength, claim.how, held, this.p.policy),
        strength,
        lifetime: claim.lasting ? 'lasting' : 'conversation',
        ...(claim.safety && { pinned: true }),
        ...(sensitive && { sensitive: true }),
        ...(claim.instructionLike && { instructionLike: true }),
        origin: statement.saidBy,
        how: claim.how,
        scope: { userId, ...(scope.agentId !== undefined && { agentId: scope.agentId }), ...(scope.runId !== undefined && { runId: scope.runId }) },
        createdAt: this.iso(),
        updatedAt: this.iso(),
      }
      if (target && (relation === 'replaces' || relation === 'contradicts')) {
        const latest = (await this.statements(userId, target.id)).at(-1)?.saidAt ?? target.updatedAt
        if (statement.saidAt < latest) {
          // Said before what we already hold, but read after it: the old value.
          memory = { ...memory, status: 'replaced' }
        } else if (relation === 'replaces' && memory.status === 'active') {
          batch.set(target, { ...target, status: 'replaced', updatedAt: this.iso(), metadata: { ...target.metadata, replacedBy: id } }, 'replaced')
        } else if (target.status === 'active' && target.strength === 'established') {
          // A weaker claim does not unseat what the person stated: it waits beside it.
          memory = { ...memory, status: 'waiting', metadata: { disputes: target.id } }
        } else {
          batch.set(target, { ...target, status: 'disputed', updatedAt: this.iso() }, 'disputed')
          memory = { ...memory, status: 'disputed', metadata: { disputes: target.id } }
        }
      }
      batch.set(undefined, memory, 'added')
      remembered.set(id, memory)
      touched.add(id)
    }
    await this.write(userId, batch, 'model')
    const after = await Promise.all([...touched].map((id) => this.get(userId, id)))
    return after.filter((m): m is Memory => !!m)
  }

  /** Facts the host states itself. They are the user's words, so they are established. */
  stated(scope: Scope & { runId: string }, facts: StatedFact[], entry: TimelineEntry): Promise<Memory[]> {
    return this.locked(scope.userId, () =>
      this.absorb(
        scope,
        facts.map((f) => ({
          claim: {
            claim: screenText(f.claim, this.p.redact), subject: f.subject ?? 'user', attribute: f.attribute ?? '', from: [entry.seq], how: 'said' as const,
            stance: 'asserted' as const, direct: true, lasting: true, sensitive: !!f.sensitive, remember: true, safety: f.pinned,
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
        return
      }
      const batch = new Batch()
      batch.set(memory, undefined, 'deleted')
      batch.puts.push({ collection: 'forgotten', id, data: { claim: memory.memory, hidden: sources } satisfies Forgotten })
      await this.write(userId, batch, 'user')
      await this.p.store.hide(userId, sources, true)
    })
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
  async recall(scope: Scope, query: string, o: { project?: string; limit: number; threshold?: number }): Promise<{ memory: Memory; confirmed: boolean; score: number }[]> {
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
    for (const status of ['active!', 'waiting!']) {
      for (const doc of await this.p.store.docs(userId, 'memory', { a: status, limit: ALL })) {
        if (!ranked.has(doc.id)) ranked.set(doc.id, { memory: doc.data as Memory, score: 0 })
      }
    }
    return [...ranked.values()]
      .flatMap(({ memory, score }) => {
        const confirmed = this.mayUse(memory, scope, now, o.project)
        return confirmed === undefined ? [] : [{ memory, confirmed, score }]
      })
      .sort((a, b) => Number(!!b.memory.pinned) - Number(!!a.memory.pinned) || b.score - a.score)
      .filter(capOthers(o.limit))
  }

  /** Whether the memory may be used here: confirmed or not, or undefined when it may not. */
  private mayUse(memory: Memory, scope: Scope, now: Date, project?: string): boolean | undefined {
    if (memory.status !== 'active' && memory.status !== 'waiting') return undefined
    if (scope.agentId !== undefined && memory.scope.agentId !== undefined && memory.scope.agentId !== scope.agentId) return undefined
    if (memory.valid?.to && memory.valid.to.slice(0, 10) < now.toISOString().slice(0, 10)) return undefined
    // With no project given the memory is kept and shows its condition.
    if (project !== undefined && memory.appliesWhen.length > 0 && !memory.appliesWhen.includes(project)) return undefined
    const here = scope.runId !== undefined && memory.scope.runId === scope.runId
    if (memory.lifetime === 'conversation' && !here) return undefined
    if (memory.status === 'active') return memory.strength === 'established'
    return here || usableWhileWaiting(memory, this.p.policy, now) ? false : undefined
  }

  /** Safety facts that may not be used yet and bear on the moment: to be asked about, not dropped. */
  async toAsk(scope: Scope): Promise<Memory[]> {
    const docs = await this.p.store.docs(scope.userId, 'memory', { a: 'waiting!', limit: ALL })
    return docs.map((d) => d.data as Memory).filter((m) => this.mayUse(m, scope, this.p.now()) === undefined && m.lifetime === 'lasting' && !m.instructionLike)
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
