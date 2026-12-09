// @vitest-environment node
// Closes the ledger rows of the Python twin's service and store tests (test_agent_memory_service.py, test_agent_memory_store.py) where the
// REST case file and the store contract do not already say it: a store that fails in the middle of a write leaves nothing half written,
// the wrong kind of key is refused, and a bad audit entry never reaches the database.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryApp } from './app'
import { PgMemoryStore, type PgPoolLike } from './pg-store'
import { InMemoryMemoryStore, ownerAdapter, type MemoryStore, type StoredRecord } from './store'

const OWNER = 'org-1:user-1'
const FLAGS = { AUDIT_MEMORY_WRITE_GATE: '1', AUDIT_MEMORY_AUDIT_LOG: '1' }
const clock = () => '2026-01-01T00:00:00.000Z'

/** Wraps a store and throws on the Nth mutating call (setList / setState / delete), as the Python test's FailingStore did. */
class FailingStore implements MemoryStore {
  calls = 0
  constructor(private readonly inner: MemoryStore, private readonly failAt: number) {}
  private tick(): void {
    this.calls++
    if (this.calls === this.failAt) throw new Error('injected store failure')
  }
  getList(o: string, k: string) { return this.inner.getList(o, k) }
  getState(o: string, k: string) { return this.inner.getState(o, k) }
  keys(o: string) { return this.inner.keys(o) }
  transaction<T>(o: string, task: () => Promise<T>) { return this.inner.transaction(o, task) }
  async setList(o: string, k: string, items: StoredRecord[]) { this.tick(); return this.inner.setList(o, k, items) }
  async setState(o: string, k: string, v: StoredRecord) { this.tick(); return this.inner.setState(o, k, v) }
  async delete(o: string, k: string) { this.tick(); return this.inner.delete(o, k) }
}

const appOver = (store: MemoryStore) => createMemoryApp({ store, env: FLAGS, clock, authorize: () => ({ userId: OWNER }) })
const post = (app: ReturnType<typeof appOver>, path: string, body: unknown) =>
  app.fetch(new Request(`http://memory.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

async function dumpAll(store: MemoryStore): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const adapter = ownerAdapter(store, OWNER)
  for (const key of await store.keys(OWNER)) out[key] = await adapter.get(key)
  return out
}

const judged = { containsSecret: false, looksLikeInstruction: false }

// The app logs an unhandled error before it answers 500; these tests cause it on purpose.
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('a store failure in the middle of a record request leaves no partial write', () => {
  // Supersession plus a pending candidate in one request touches retired, session, durable, audit and pending.
  it.each([1, 2, 3, 4])('the %dth write fails', async (failAt) => {
    const inner = new InMemoryMemoryStore()
    const seed = await post(appOver(inner), '/memory/facts', { candidates: [{ text: 'city is Oslo', durable: true, source: 'user_asserted', key: 'city' }] })
    expect(seed.status).toBe(200)
    const before = await dumpAll(inner)

    const flaky = new FailingStore(inner, failAt)
    const res = await post(appOver(flaky), '/memory/facts', {
      candidates: [
        { text: 'city is Bergen', durable: true, source: 'user_asserted', key: 'city' },
        { text: 'likes tea', durable: true, source: 'model_inferred', confidence: 'medium', judgement: judged },
      ],
    })
    expect(res.status).toBe(500)
    expect(flaky.calls).toBeGreaterThanOrEqual(failAt) // the Nth write really was reached
    expect(await dumpAll(inner)).toEqual(before)
  })

  it('an undo that fails halfway changes nothing', async () => {
    const inner = new InMemoryMemoryStore()
    const app = appOver(inner)
    for (const text of ['city is Oslo', 'city is Bergen']) {
      await post(app, '/memory/facts', { candidates: [{ text, durable: true, source: 'user_asserted', key: 'city' }] })
    }
    const log = (await inner.getList(OWNER, 'memory:audit')) as { seq: number }[]
    const before = await dumpAll(inner)
    const res = await post(appOver(new FailingStore(inner, 2)), `/memory/history/${log[log.length - 1].seq}/undo`, {})
    expect(res.status).toBe(500)
    expect(await dumpAll(inner)).toEqual(before)
  })
})

describe('the kind of a key', () => {
  it('a list key refuses an object and a state key refuses a list (the owner adapter the service stores through)', async () => {
    const adapter = ownerAdapter(new InMemoryMemoryStore(), OWNER)
    await expect(adapter.set('facts:durable', { off: true })).rejects.toThrow('not a list')
    await expect(adapter.set('memory:off', [])).rejects.toThrow('not a state object')
  })
})

/** A pool that records every query: a refusal must happen before any SQL is sent. */
function recordingPool(): { pool: PgPoolLike; sent: string[] } {
  const sent: string[] = []
  const query = async (text: string) => { sent.push(text); return { rows: [] } }
  return { sent, pool: { query, connect: async () => ({ query, release() {} }), end: async () => {} } }
}

describe('the Postgres store refuses what the database must never see', () => {
  it('the wrong kind of key', async () => {
    const { pool, sent } = recordingPool()
    const store = new PgMemoryStore(pool)
    await expect(store.getList(OWNER, 'memory:off')).rejects.toThrow('not a list key')
    await expect(store.setState(OWNER, 'facts:durable', {})).rejects.toThrow('not a state key')
    expect(sent).toEqual([])
  })

  it('an audit entry without a positive integer seq, and a duplicate seq', async () => {
    const { pool, sent } = recordingPool()
    const store = new PgMemoryStore(pool)
    const entry = (seq: number) => ({ seq, at: '2026-01-01T00:00:00.000Z', op: 'add', factId: `f${seq}`, store: 'durable' })
    await expect(store.setList(OWNER, 'memory:audit', [{ op: 'add' }])).rejects.toThrow('positive integer seq')
    await expect(store.setList(OWNER, 'memory:audit', [entry(0)])).rejects.toThrow('positive integer seq')
    await expect(store.setList(OWNER, 'memory:audit', [entry(1), entry(1)])).rejects.toThrow('duplicate audit seq')
    expect(sent).toEqual([])
  })
})
