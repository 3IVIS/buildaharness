// One owner's memory: the shared `FactMemoryService` (packages/runtime/src/parts/fact-memory-service.ts) wired to a `MemoryStore` through its
// ports. Nothing here decides anything about facts: the gate, the write route, supersession, audit, undo, confirm, reject and forget are the
// shared part's; this file supplies the keys, the clock, the flags, the transaction (the store's) and the one durable commit point.
import {
  FactMemoryService, FactTransaction, KeyValueFactRepository, appendAuditEntries, landingTier, resolveMemoryWriteMode,
  type FactMemoryPorts, type MemoryWriteMode, type ServiceAuditDraft, type ServiceFact,
} from '@buildaharness/runtime'
import { AUDIT_LOG_KEEP, DEFAULT_BUDGET_CHARS, STORE_KEYS, TIER_PRIORITY } from './contract'
import { ownerAdapter, type MemoryStore } from './store'

/** A stored fact: the shared part's fields plus the ones the memory contract adds. */
export interface Fact extends ServiceFact {
  durable: boolean
  confidence?: 'high' | 'medium' | 'low'
  category?: string
  project?: string
  supersedes?: string
  retiredAt?: string
  origin?: string
  evidence?: string
  flagged?: boolean
}

type Contradiction = { beliefIds: string[]; description?: string }
type Corroboration = { existingId: string }
export type MemoryService = FactMemoryService<Fact, never, Contradiction, Corroboration, FactTransaction>

export interface MemoryFlags {
  writeGate: boolean
  auditLog: boolean
}

const TRUE = new Set(['1', 'true', 'on', 'yes', 'enabled'])
const flag = (raw: string | undefined): boolean => raw !== undefined && TRUE.has(raw.trim().toLowerCase())

/** The two flags and the write mode, read from an environment on every request (`AUDIT_MEMORY_WRITE_GATE`, `AUDIT_MEMORY_AUDIT_LOG`, `AGENT_MEMORY_WRITE_MODE`). */
export function readMemoryConfig(env: Record<string, string | undefined>): { flags: MemoryFlags; writeMode: MemoryWriteMode } {
  return {
    flags: { writeGate: flag(env.AUDIT_MEMORY_WRITE_GATE), auditLog: flag(env.AUDIT_MEMORY_AUDIT_LOG) },
    writeMode: resolveMemoryWriteMode(env.AGENT_MEMORY_WRITE_MODE ?? ''),
  }
}

export interface OwnerMemoryOptions {
  store: MemoryStore
  owner: string
  clock: () => string
  flags: MemoryFlags
  writeMode: MemoryWriteMode
  /** The `?project=` of the request: category=project facts are stamped with it and the rendered block is scoped to it. */
  project?: string
  budgetChars?: number
}

export interface OwnerMemory {
  service: MemoryService
  store: MemoryStore
  owner: string
  flags: MemoryFlags
  writeMode: MemoryWriteMode
  budgetChars: number
  clock: () => string
  project: string
  /** Lists straight from the store (read-only views). */
  list<T>(key: string): Promise<T[]>
  isOff(): Promise<boolean>
  setOff(off: boolean): Promise<void>
  /** The candidates the next `service.recordFacts()` will write (the part takes them from this port instead of classifying a message). */
  stageTurnFacts(facts: Fact[]): void
  /** Overrides the `turn` of every audit entry written until it is cleared (a record request names its own turn). */
  setAuditTurn(turn: string | undefined): void
}

export const migrateFact = (f: Fact): Fact => (f.source ? f : { ...f, source: 'user_asserted' })

export function openOwnerMemory(o: OwnerMemoryOptions): OwnerMemory {
  const { store, owner, clock, flags } = o
  const budgetChars = o.budgetChars ?? DEFAULT_BUDGET_CHARS
  const adapter = ownerAdapter(store, owner)
  const repo = new KeyValueFactRepository(adapter)
  const keys = { ...STORE_KEYS, consolidationState: STORE_KEYS.consolidationState }
  let staged: Fact[] = []
  let auditTurn: string | undefined

  const withTurn = (drafts: ServiceAuditDraft<Fact>[]): ServiceAuditDraft<Fact>[] => (auditTurn === undefined ? drafts : drafts.map((d) => ({ ...d, turn: auditTurn as string })))

  const appendAudit = async (tx: FactTransaction, drafts: ServiceAuditDraft<Fact>[]): Promise<void> => {
    if (!flags.auditLog || drafts.length === 0) return
    const state = await store.getState(owner, keys.consolidationState)
    const watermark = typeof state?.lastSeq === 'number' ? state.lastSeq : 0
    const log = await tx.list<never>(keys.audit)
    tx.put(keys.audit, appendAuditEntries(log, withTurn(drafts), { at: clock(), keep: AUDIT_LOG_KEEP, watermark }))
  }

  const ports: FactMemoryPorts<Fact, never, Contradiction, Corroboration, FactTransaction> = {
    repo,
    raw: adapter,
    keys: { durable: keys.durable, pending: keys.pending, rejected: keys.rejected, retired: keys.retired, archive: keys.archive, audit: keys.audit, proposals: keys.proposals, consolidationState: keys.consolidationState },
    sessionKey: (sessionId) => `${keys.sessionPrefix}${sessionId}`,
    clock,
    currentProject: () => o.project ?? '',
    writeMode: () => o.writeMode,
    budgetChars: () => budgetChars,
    factCap: 20,
    flags: { budgetedRender: () => true, writeGate: () => flags.writeGate, auditLog: () => flags.auditLog, consolidation: () => false, semanticContradiction: () => false },
    isMemoryOff: async () => (await store.getState(owner, keys.off))?.off === true,
    // The store serialises this owner's writers and lands every list the task touched together (Postgres: one database transaction).
    transaction: (task) => store.transaction(owner, async () => {
      const tx = new FactTransaction(repo)
      const result = await task(tx)
      await tx.commit([keys.audit])
      return result
    }),
    // The ONLY writer of the durable list.
    commitDurable: async (tx, next, drafts = []) => {
      tx.put(keys.durable, next)
      await appendAudit(tx, drafts)
    },
    appendAudit: async (drafts, tx) => {
      if (tx) await appendAudit(tx, drafts)
    },
    emitEvents: async () => {},
    migrate: migrateFact,
    inKnowledge: () => false,
    render: { tierOf: (f) => landingTier(f), tierPriority: TIER_PRIORITY },
    buildTurnFacts: () => staged,
    checkContradictions: async () => ({ contradictions: [], corroborations: [] }),
    proposeConsolidation: async () => undefined,
    retentionDays: () => 90,
    archiveCandidates: () => [],
  }

  return {
    service: new FactMemoryService(ports),
    store,
    owner,
    flags,
    writeMode: o.writeMode,
    budgetChars,
    clock,
    project: o.project ?? '',
    list: <T>(key: string) => repo.list<T>(key),
    isOff: ports.isMemoryOff,
    setOff: (off) => store.transaction(owner, () => store.setState(owner, keys.off, { off, at: clock() })),
    stageTurnFacts: (facts) => { staged = facts },
    setAuditTurn: (turn) => { auditTurn = turn },
  }
}
