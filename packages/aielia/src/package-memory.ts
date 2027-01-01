// Fact memory kept by @buildaharness/memory instead of the key-value lists (config `memoryEngine: 'package'`).
// Reminders, episodic digests, `/memory off`, the forgotten screen and the prompt's facts block stay as they are; only
// where facts live and how they are judged changes. Used by both surfaces: a surface supplies the store.
import { askModel, factId, MEMORY_FORGOTTEN_KEY } from '@buildaharness/runtime'
import type { ILLMClient, MemoryAdapter, TokenUsage, ChatMessage, FactMemoryStatus } from '@buildaharness/runtime'
import { createMemory, type Change, type Memory, type MemoryClient, type MemoryPolicy, type Model, type RecordStore, type Statement } from '@buildaharness/memory'
import {
  MemoryService, renderFactsBlock, REJECTED_FACTS_KEY, PENDING_CONFIRMATION_KEY, DURABLE_FACTS_KEY, RETIRED_FACTS_KEY,
  type PendingFact, type RejectedFact, type AuditEntry, type AuditOp, type MemorySummary, type MemoryExport,
} from './memory-service.js'
import { migrateFact, type UserFact } from './fact-extraction.js'
import { withoutAttachedText } from './attachments.js'
import type { MemoryImport } from './import-files.js'

export type MemoryEngine = 'classic' | 'package'
export const MEMORY_ENGINES: readonly MemoryEngine[] = ['classic', 'package']

/** Aielia is one person's assistant, so it has one user. */
const USER = 'owner'
const filters = { userId: USER }
/** Set once today's facts have been copied across. The old lists are left where they are. */
export const MIGRATED_KEY = 'memory-engine:migrated'

export interface PackageMemoryPorts {
  store: RecordStore
  llm: ILLMClient
  model: () => string | undefined
  currentProject: () => string
  budgetChars: () => number
  policyWriteMode: () => NonNullable<MemoryPolicy['writeMode']>
  transcript: (sessionId: string) => Promise<ChatMessage[]>
  /** Whether the conversation may still spend; when not, what was said is kept and read later. */
  maySpend: (sessionId: string) => Promise<boolean>
  spend: (sessionId: string, usage: TokenUsage) => Promise<void>
  onError?: (error: unknown) => void
}

/** A short stable id, so that copying the same fact twice adds nothing and no user text ends up in an id. */
function stableId(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ text.charCodeAt(i), 0x811c9dc5)
  }
  return `aielia-${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`
}

const isProject = (condition: string): boolean => !condition.includes(':')

function toFact(m: Memory): UserFact {
  const confirmed = m.status === 'active' && m.strength === 'established'
  const project = m.appliesWhen.find(isProject)
  return {
    text: m.memory,
    extractedAt: m.createdAt,
    sourceTurn: m.scope.runId ?? 'memory',
    durable: m.lifetime === 'lasting',
    source: confirmed ? 'user_asserted' : 'model_inferred',
    ...(!confirmed && { confidence: 'medium' as const }),
    ...(project !== undefined && { project }),
    ...(m.status === 'replaced' && { retiredAt: m.updatedAt }),
  }
}

const OPS: Record<Change['reason'], AuditOp> = {
  added: 'add', supported: 'replace', updated: 'replace', replaced: 'replace', disputed: 'replace',
  confirmed: 'confirm', rejected: 'reject', retracted: 'reject', deleted: 'remove', expired: 'retire', undone: 'undo',
}

export class PackageMemoryService extends MemoryService {
  readonly client: MemoryClient
  private session = 'memory'
  private migration?: Promise<void>

  constructor(
    private readonly ports: PackageMemoryPorts,
    private readonly kv: MemoryAdapter,
    ...base: ConstructorParameters<typeof MemoryService>
  ) {
    super(...base)
    const model: Model = {
      complete: async (system, input, schema) => {
        const session = this.session
        if (!(await ports.maySpend(session))) throw new Error('the spend limit is reached: memory reads this later')
        return askModel<unknown>({
          client: ports.llm,
          // Not every backend enforces a schema, so it is stated as well.
          system: `${system}\nAnswer with only a JSON object that matches this JSON Schema: ${JSON.stringify(schema)}`,
          input,
          schema,
          model: ports.model(),
          onUsage: (usage) => void ports.spend(session, usage),
          read: (parsed) => parsed,
          onUnusable: 'throw',
        })
      },
    }
    this.client = createMemory({
      store: ports.store,
      model,
      // Health and the like are stored like other facts, as Aielia has always done: one person, their own machine.
      policy: {
        batchSize: 1,
        sensitive: 'store',
        get writeMode() {
          return ports.policyWriteMode()
        },
      },
      onError: ports.onError,
    })
  }

  /** Waits for the reading of earlier turns to finish (before the process exits, and in tests). */
  idle(): Promise<void> {
    return this.client.idle()
  }

  // ── Writing ───────────────────────────────────────────────────────────────

  override async recordFacts(sessionId: string, userMessage: string, _statedFacts: Parameters<MemoryService['recordFacts']>[2], _onUsage?: (usage: TokenUsage) => void): ReturnType<MemoryService['recordFacts']> {
    const nothing = { contradictions: [], corroborations: [] }
    if (await this.isMemoryOff()) return nothing
    await this.ready()
    this.session = sessionId
    try {
      const transcript = withoutAttachedText(await this.visibleToMemory(await this.ports.transcript(sessionId)))
      // The reply this message answers, so that "yes, do that" can be understood.
      let at = transcript.length - 1
      while (at >= 0 && !(transcript[at]!.role === 'user' && transcript[at]!.content === userMessage)) at--
      const before = (at < 0 ? transcript : transcript.slice(0, at)).filter((m) => m.role === 'assistant' && m.content.trim() !== '').at(-1)
      await this.client.add(
        [...(before ? [{ role: 'assistant' as const, content: before.content }] : []), { role: 'user' as const, content: userMessage }],
        { userId: USER, runId: sessionId, project: this.ports.currentProject() || undefined },
      )
      this.writeCount++
    } catch (error) {
      // Memory never breaks a turn.
      this.ports.onError?.(error)
    }
    return nothing
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  private async all(status: Memory['status'][]): Promise<Memory[]> {
    await this.ready()
    const found: Memory[] = []
    let cursor: string | undefined
    do {
      const page = await this.client.getAll({ filters, status, limit: 1000, cursor })
      found.push(...page.results)
      cursor = page.cursor
    } while (cursor)
    return found.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1))
  }

  /**
   * What is used now: the active memories. A guess stays out of the prompt until the person confirms it, as Aielia
   * has always done (the library on its own would use ordinary ones, marked unconfirmed).
   */
  private async live(sessionId: string): Promise<Memory[]> {
    return (await this.all(['active'])).filter((m) => m.lifetime === 'lasting' || m.scope.runId === sessionId)
  }

  override async loadFacts(sessionId: string, opts: { record?: boolean } = {}): ReturnType<MemoryService['loadFacts']> {
    const facts = (await this.live(sessionId)).map(toFact)
    const project = this.ports.currentProject()
    const rendered = renderFactsBlock(facts.filter((f) => !f.project || f.project === project), this.ports.budgetChars())
    if (opts.record !== false) {
      this.lastDroppedCount = rendered.droppedCount
      this.core.lastInjectedBlock = rendered.block
      this.core.lastInjection = { facts: rendered.shown.map((f) => ({ text: f.text, unconfirmed: f.source === 'model_inferred' })), notShown: rendered.droppedCount }
    }
    return { facts, factsBlock: rendered.block, knownFactKeys: [] }
  }

  override async getDurableFacts(): Promise<UserFact[]> {
    return (await this.live('')).map(toFact)
  }

  private async waiting(): Promise<Memory[]> {
    return this.all(['waiting', 'disputed'])
  }

  private async pendingFacts(): Promise<PendingFact[]> {
    return (await this.waiting()).map((m) => ({ ...toFact(m), source: 'model_inferred', confidence: 'medium', category: 'other' }))
  }

  override async getMemorySummary(sessionId: string): Promise<MemorySummary> {
    return { ...(await super.getMemorySummary(sessionId)), pending: await this.pendingFacts() }
  }

  override async exportMemory(sessionId: string): Promise<MemoryExport> {
    const base = await super.exportMemory(sessionId)
    return {
      ...base,
      pending: await this.pendingFacts(),
      ...(base.retired && { retired: await this.listArchive() }),
      ...(base.audit && { audit: await this.getAuditLog(Number.MAX_SAFE_INTEGER) }),
    }
  }

  override async getMemoryStatus(sessionId: string): Promise<FactMemoryStatus> {
    const base = await super.getMemoryStatus(sessionId)
    const { facts } = await this.loadFacts(sessionId, { record: false })
    const pending = await this.waiting()
    return {
      ...base,
      liveFacts: facts.length,
      storeChars: facts.reduce((n, f) => n + f.text.length + 3, 0),
      pending: pending.length,
      flaggedPending: 0,
      retired: (await this.all(['replaced'])).length,
      auditEnabled: true,
      auditEntries: (await this.client.changes({ filters, limit: 1000 })).length,
    }
  }

  // ── The person's own actions ──────────────────────────────────────────────

  /** Forgetting and rejecting also take the fact out of the old lists, so that it stays gone if the setting is switched back. */
  private async dropFromOldLists(text: string): Promise<void> {
    for (const key of [DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, RETIRED_FACTS_KEY]) {
      const list = ((await this.kv.get(key)) as { text: string }[] | undefined) ?? []
      const kept = list.filter((f) => f.text !== text)
      if (kept.length !== list.length) await this.kv.set(key, kept)
    }
  }

  override async forgetFact(index: number, sessionId: string, erase = false): Promise<UserFact | undefined> {
    this.session = sessionId
    const memory = (await this.live(sessionId))[index]
    if (!memory) return undefined
    const fact = toFact(memory)
    await this.client.delete(memory.id, { filters, erase })
    await this.dropFromOldLists(fact.text)
    await this.forgotten.forget({ id: factId(fact), text: fact.text }, erase)
    return fact
  }

  override async confirmPendingFact(index: number): ReturnType<MemoryService['confirmPendingFact']> {
    const memory = (await this.waiting())[index]
    return memory && { fact: toFact(await this.client.confirm(memory.id, { filters })) }
  }

  override async rejectPendingFact(index: number): ReturnType<MemoryService['rejectPendingFact']> {
    const memory = (await this.waiting())[index]
    if (!memory) return undefined
    const fact = (await this.pendingFacts())[index]!
    await this.client.reject(memory.id, { filters })
    await this.dropFromOldLists(memory.memory)
    return fact
  }

  /** The new memory gives waiting facts no category: they are all "other". */
  override async confirmPendingCategory(category: string): ReturnType<MemoryService['confirmPendingCategory']> {
    const confirmed = []
    for (const memory of category === 'other' ? await this.waiting() : []) confirmed.push({ fact: toFact(await this.client.confirm(memory.id, { filters })) })
    return confirmed
  }

  override async rejectPendingCategory(category: string): ReturnType<MemoryService['rejectPendingCategory']> {
    const rejected = category === 'other' ? await this.pendingFacts() : []
    for (const memory of category === 'other' ? await this.waiting() : []) await this.client.reject(memory.id, { filters })
    return rejected
  }

  override async listArchive(): Promise<UserFact[]> {
    return (await this.all(['replaced'])).reverse().map(toFact)
  }

  override async forgetArchived(index: number): Promise<UserFact | undefined> {
    const memory = (await this.all(['replaced'])).reverse()[index]
    if (!memory) return undefined
    const fact = toFact(memory)
    await this.client.delete(memory.id, { filters, erase: true })
    await this.dropFromOldLists(fact.text)
    await this.forgotten.forget({ id: factId(fact), text: fact.text }, true)
    return fact
  }

  override async restoreArchivedFact(index: number): Promise<UserFact | undefined> {
    const memory = (await this.all(['replaced'])).reverse()[index]
    return memory && toFact(await this.client.confirm(memory.id, { filters }))
  }

  override async getAuditLog(limit = 20): ReturnType<MemoryService['getAuditLog']> {
    await this.ready()
    const changes = await this.client.changes({ filters, limit: Math.min(limit, 1000) })
    return changes.map((c): AuditEntry => {
      const memory = c.after ?? c.before!
      return {
        seq: c.seq,
        at: c.at,
        op: OPS[c.reason],
        factId: factId(toFact(memory)),
        ...(c.before && { before: toFact(c.before) }),
        ...(c.after && { after: toFact(c.after) }),
        store: memory.status === 'rejected' ? 'rejected' : memory.status === 'waiting' || memory.status === 'disputed' ? 'pending' : 'durable',
        writer: c.by,
        turn: memory.scope.runId ?? 'memory',
      }
    })
  }

  override async undoAudit(seq: number): Promise<{ ok: boolean; message: string }> {
    const entry = (await this.getAuditLog(1000)).find((e) => e.seq === seq)
    if (!entry) return { ok: false, message: `No change #${seq} in the history.` }
    try {
      await this.client.undo(seq, { filters })
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    if (entry.op === 'remove' && entry.before) await this.forgotten.restore(factId(entry.before))
    return { ok: true, message: `Undid change #${seq}.` }
  }

  // ── Writers of the old store that the new memory replaces ────────────────
  // It reads the conversations itself, so what these would propose is already its work.

  override async submitCandidate(): ReturnType<MemoryService['submitCandidate']> {
    return { route: 'dropped' }
  }
  override async stageReviewerOps(): ReturnType<MemoryService['stageReviewerOps']> {
    return { staged: 0, sessionScoped: 0, refused: 0, aborted: false }
  }
  override async flushBeforeCompaction(): Promise<number> {
    return 0
  }
  protected override async queueFlushCandidates(): Promise<number> {
    return 0
  }
  override async consolidate(): ReturnType<MemoryService['consolidate']> {
    return { status: 'unavailable', message: 'The new memory keeps itself current: there is nothing to consolidate.' }
  }

  // ── Bringing facts in ─────────────────────────────────────────────────────

  /** Copies the facts held so far, once. Nothing is removed from where they were. */
  private ready(): Promise<void> {
    this.migration ??= this.migrate().catch((error) => {
      this.migration = undefined
      throw error
    })
    return this.migration
  }

  private async migrate(): Promise<void> {
    if (await this.kv.get(MIGRATED_KEY)) return
    const list = async <T>(key: string): Promise<T[]> => ((await this.kv.get(key)) as T[] | undefined) ?? []
    const counts = await this.copy({
      facts: (await list<UserFact>(DURABLE_FACTS_KEY)).map(migrateFact),
      pending: await list<PendingFact>(PENDING_CONFIRMATION_KEY),
      retired: (await list<UserFact>(RETIRED_FACTS_KEY)).map(migrateFact),
      rejected: await list<RejectedFact>(REJECTED_FACTS_KEY),
    })
    const forgotten = ((await this.kv.get(MEMORY_FORGOTTEN_KEY)) as { facts?: { text: string }[] } | undefined)?.facts ?? []
    if (forgotten.length > 0) await this.client.neverLearn(forgotten.map((f) => f.text), { filters })
    await this.kv.set(MIGRATED_KEY, { at: new Date().toISOString(), ...counts })
  }

  private async copy(from: { facts: UserFact[]; pending: UserFact[]; retired?: UserFact[]; rejected?: RejectedFact[] }): Promise<{ facts: number; pending: number }> {
    const memories: Memory[] = []
    const statements: Statement[] = []
    const add = (fact: Pick<UserFact, 'text'> & Partial<UserFact>, status: Memory['status']): void => {
      const id = stableId(`${status}|${fact.text}|${fact.extractedAt ?? ''}`)
      const said = fact.source !== 'model_inferred' && fact.source !== 'observed'
      const at = fact.extractedAt ?? new Date().toISOString()
      const strength = said || (status === 'active' && fact.confidence === 'high') ? 'established' : 'possible'
      memories.push({
        id,
        memory: fact.text,
        appliesWhen: fact.project ? [fact.project] : [],
        status,
        strength,
        lifetime: fact.durable === false ? 'conversation' : 'lasting',
        origin: 'user',
        how: said ? 'said' : 'inferred',
        scope: { userId: USER },
        createdAt: at,
        updatedAt: at,
        metadata: { importedFrom: 'aielia' },
      })
      // The words it came from were not kept: the evidence says when, and that the source is not recorded.
      statements.push({
        id: `${id}-source`, memoryId: id, saidBy: 'user', how: said ? 'said' : 'inferred', stance: 'asserted', effect: 'supports',
        ref: { conversationId: fact.sourceTurn ?? 'aielia', seq: 0, entryId: `${id}-source-not-recorded` }, confidence: 'direct', saidAt: at, recordedAt: at,
      })
    }
    for (const f of from.facts) add(f, 'active')
    for (const f of from.pending) add(f, 'waiting')
    for (const f of from.retired ?? []) add(f, 'replaced')
    for (const f of from.rejected ?? []) add({ text: f.text, extractedAt: f.rejectedAt }, 'rejected')
    if (memories.length > 0) await this.client.import({ schemaVersion: 1, entries: [], memories, statements }, { filters })
    return { facts: from.facts.length, pending: from.pending.length }
  }

  override async importMemory(data: MemoryImport): ReturnType<MemoryService['importMemory']> {
    if (await this.isMemoryOff()) return { status: 'blocked' }
    await this.ready()
    const held = new Set((await this.all(['active', 'waiting', 'disputed', 'replaced', 'rejected'])).map((m) => m.memory))
    const fresh = (facts: UserFact[]): UserFact[] => facts.filter((f) => !held.has(f.text) && Boolean(held.add(f.text)))
    const added = await this.copy({ facts: fresh(data.facts), pending: fresh(data.pending) })
    const reminders = await super.importMemory({ ...data, facts: [], pending: [] })
    return { status: 'done', ...added, reminders: reminders.status === 'done' ? reminders.reminders : 0 }
  }
}
