// The scripted history of the golden records, shared by the golden test and the store contract test (so a Postgres store is held to the same
// files). The Python twin replays the same steps in adapter/tests/test_memory_rest_cases.py (`_write_golden_script`).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openOwnerMemory, type OwnerMemory } from './memory'
import { recordCandidates } from './record'
import { isListKey, type MemoryStore } from './store'
import { STORE_KEYS } from './contract'
import type { CandidateIn } from './validate'

export const OWNER = 'golden:owner'
const CLOCK = '2026-01-01T00:00:00.000Z'
export const GOLDEN = join(__dirname, '../golden')

const judged = { containsSecret: false, looksLikeInstruction: false }
const user = (text: string, extra: Partial<CandidateIn> = {}): CandidateIn => ({ text, durable: true, source: 'user_asserted', ...extra })
const guess = (text: string, confidence: string, extra: Partial<CandidateIn> = {}): CandidateIn => ({ text, durable: true, source: 'model_inferred', confidence, judgement: judged, ...extra })

function open(store: MemoryStore): OwnerMemory {
  return openOwnerMemory({ store, owner: OWNER, clock: () => CLOCK, flags: { writeGate: true, auditLog: true }, writeMode: 'staged' })
}

/** The scripted history: the same steps, in the same order, as `_write_golden_script` in the Python test. */
export async function writeScript(store: MemoryStore): Promise<void> {
  const m = open(store)
  const record = (candidates: CandidateIn[]) => recordCandidates(m, { sessionId: 's1', candidates, writer: 'in_turn' })
  await record([user('Lives in Oslo.', { key: 'city', category: 'location' })])
  await record([user('Lives in Rome.', { key: 'city', category: 'location' })])
  await record([user('Likes tea.', { durable: false })])
  await record([guess('Maybe likes jazz.', 'medium'), guess('Maybe likes opera.', 'medium'), guess('Has a dentist.', 'high', { category: 'health' })])
  await m.service.confirmPendingFact(0)
  await m.service.rejectPendingFact(0)
  await m.service.forgetFact(0, 's1')
  const log = await m.list<{ seq: number }>(STORE_KEYS.audit)
  await m.service.undoAudit(log[log.length - 1].seq)
  await m.setOff(true)
}

export async function dump(store: MemoryStore): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const key of await store.keys(OWNER)) out[key] = isListKey(key) ? await store.getList(OWNER, key) : await store.getState(OWNER, key)
  return out
}

/** What a reader gets from a store: the same fields as `_read_everything` in the Python test. */
export async function readEverything(store: MemoryStore): Promise<Record<string, unknown>> {
  const m = open(store)
  const { facts, factsBlock } = await m.service.loadFacts('s1', { record: false })
  const audit = await m.list<unknown>(STORE_KEYS.audit)
  return {
    facts,
    facts_block: factsBlock,
    dropped_count: 0,
    durable: await m.list(STORE_KEYS.durable),
    pending: await m.service.pendingList(),
    rejected: await m.list(STORE_KEYS.rejected),
    retired: await m.list(STORE_KEYS.retired),
    audit: audit.slice(-10_000),
    off: await m.isOff(),
  }
}

export const sorted = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]))
export const goldenFile = (name: string) => JSON.parse(readFileSync(join(GOLDEN, name), 'utf8')) as { owner: string; store: Record<string, unknown>; read: Record<string, unknown> }
export const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown

export async function load(store: MemoryStore, dumped: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(dumped)) {
    if (Array.isArray(value)) await store.setList(OWNER, key, value)
    else await store.setState(OWNER, key, value as Record<string, never>)
  }
}

