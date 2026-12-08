// The Postgres store, over the tables Alembic migration 0013 already creates (agent_memory_facts, agent_memory_audit, agent_memory_state):
// the same rows the Python `SqlMemoryStore` reads and writes, so a database filled by either side is read by the other. The schema stays
// under Alembic; `ensureSchema()` exists for tests and local runs only.
//
// `pg` is an OPTIONAL peer dependency: this file never imports it at load time. `createPgMemoryStore({ connectionString })` loads it with a
// dynamic import and fails with a plain message when it is not installed; a caller that already has a pool passes `{ pool }` and `pg` is not
// needed here at all. Writers of one owner are serialised the way the Python store does on Postgres: one database transaction that first
// locks the owner's `__lock__` row in agent_memory_state.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { isListKey, type MemoryStore, type StoredRecord } from './store'
import { STORE_KEYS } from './contract'

/** The part of a `pg` client this store uses. */
export interface PgClientLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
  release(): void
}
/** The part of a `pg` pool this store uses. */
export interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
  connect(): Promise<PgClientLike>
  end(): Promise<void>
}

const EMPTY_FACT_POSITION = -1
const EMPTY_AUDIT_SEQ = 0
const LOCK_STATE_KEY = '__lock__'

export const PG_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS agent_memory_facts (
     id UUID PRIMARY KEY, owner_id VARCHAR NOT NULL, store VARCHAR NOT NULL, position INTEGER NOT NULL,
     fact_id VARCHAR NOT NULL DEFAULT '', payload JSONB NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT uq_agent_memory_facts_owner_store_pos UNIQUE (owner_id, store, position))`,
  `CREATE INDEX IF NOT EXISTS ix_agent_memory_facts_owner_store ON agent_memory_facts (owner_id, store)`,
  `CREATE TABLE IF NOT EXISTS agent_memory_audit (
     owner_id VARCHAR NOT NULL, seq INTEGER NOT NULL, at TIMESTAMP, op VARCHAR NOT NULL DEFAULT '', store VARCHAR NOT NULL DEFAULT '',
     fact_id VARCHAR NOT NULL DEFAULT '', payload JSONB NOT NULL, CONSTRAINT pk_agent_memory_audit PRIMARY KEY (owner_id, seq))`,
  `CREATE TABLE IF NOT EXISTS agent_memory_state (
     owner_id VARCHAR NOT NULL, key VARCHAR NOT NULL, value JSONB NOT NULL, CONSTRAINT pk_agent_memory_state PRIMARY KEY (owner_id, key))`,
]

/** ISO-8601 to the naive UTC string a TIMESTAMP column takes; null when it does not parse (the payload keeps the wire string). */
function naiveUtc(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const t = Date.parse(value)
  return Number.isNaN(t) ? null : new Date(t).toISOString().replace('Z', '')
}

export class PgMemoryStore implements MemoryStore {
  private readonly tx = new AsyncLocalStorage<PgClientLike>()

  constructor(private readonly pool: PgPoolLike) {}

  async ensureSchema(): Promise<void> {
    for (const sql of PG_SCHEMA_SQL) await this.pool.query(sql)
  }

  private query(text: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> {
    const client = this.tx.getStore()
    return client ? client.query(text, params) : this.pool.query(text, params)
  }

  async getList(owner: string, key: string): Promise<StoredRecord[] | null> {
    if (!isListKey(key)) throw new Error(`not a list key: ${key}`)
    if (key === STORE_KEYS.audit) {
      const { rows } = await this.query('SELECT seq, payload FROM agent_memory_audit WHERE owner_id = $1 ORDER BY seq', [owner])
      if (rows.length === 0) return null
      return rows.filter((r) => r.seq !== EMPTY_AUDIT_SEQ).map((r) => r.payload as StoredRecord)
    }
    const { rows } = await this.query('SELECT position, payload FROM agent_memory_facts WHERE owner_id = $1 AND store = $2 ORDER BY position', [owner, key])
    if (rows.length === 0) return null
    return rows.filter((r) => r.position !== EMPTY_FACT_POSITION).map((r) => r.payload as StoredRecord)
  }

  async setList(owner: string, key: string, items: StoredRecord[]): Promise<void> {
    if (!isListKey(key)) throw new Error(`not a list key: ${key}`)
    if (key === STORE_KEYS.audit) return this.setAudit(owner, items)
    await this.query('DELETE FROM agent_memory_facts WHERE owner_id = $1 AND store = $2', [owner, key])
    const rows: [number, string, StoredRecord][] = items.length === 0
      ? [[EMPTY_FACT_POSITION, '', { empty: true }]]
      : items.map((it, i) => [i, `${String(it.text ?? '')}|${String(it.extractedAt ?? '')}`, it])
    for (const [position, factId, payload] of rows) {
      await this.query(
        'INSERT INTO agent_memory_facts (id, owner_id, store, position, fact_id, payload) VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
        [randomUUID(), owner, key, position, factId, JSON.stringify(payload)],
      )
    }
  }

  private async setAudit(owner: string, items: StoredRecord[]): Promise<void> {
    const seqs = items.map((it) => {
      const seq = it.seq
      if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= EMPTY_AUDIT_SEQ) throw new Error('audit entries need a positive integer seq')
      return seq
    })
    if (new Set(seqs).size !== seqs.length) throw new Error('duplicate audit seq')
    const { rows } = await this.query('SELECT seq, payload FROM agent_memory_audit WHERE owner_id = $1', [owner])
    const existing = new Map(rows.map((r) => [r.seq as number, r.payload as StoredRecord]))
    const wanted = new Set(items.length > 0 ? seqs : [EMPTY_AUDIT_SEQ])
    for (const seq of existing.keys()) {
      if (!wanted.has(seq)) await this.query('DELETE FROM agent_memory_audit WHERE owner_id = $1 AND seq = $2', [owner, seq])
    }
    if (items.length === 0) {
      if (!existing.has(EMPTY_AUDIT_SEQ)) {
        await this.query('INSERT INTO agent_memory_audit (owner_id, seq, payload) VALUES ($1, $2, $3::jsonb)', [owner, EMPTY_AUDIT_SEQ, JSON.stringify({ empty: true })])
      }
      return
    }
    for (const it of items) {
      const seq = it.seq as number
      const values = [naiveUtc(it.at), String(it.op ?? ''), String(it.store ?? ''), String(it.factId ?? ''), JSON.stringify(it)]
      const prior = existing.get(seq)
      if (prior === undefined) {
        await this.query('INSERT INTO agent_memory_audit (owner_id, seq, at, op, store, fact_id, payload) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)', [owner, seq, ...values])
      } else if (JSON.stringify(prior) !== JSON.stringify(it)) {
        await this.query('UPDATE agent_memory_audit SET at = $3, op = $4, store = $5, fact_id = $6, payload = $7::jsonb WHERE owner_id = $1 AND seq = $2', [owner, seq, ...values])
      }
    }
  }

  async getState(owner: string, key: string): Promise<StoredRecord | null> {
    if (isListKey(key) || key === LOCK_STATE_KEY) throw new Error(`not a state key: ${key}`)
    const { rows } = await this.query('SELECT value FROM agent_memory_state WHERE owner_id = $1 AND key = $2', [owner, key])
    return rows.length === 0 ? null : (rows[0].value as StoredRecord)
  }

  async setState(owner: string, key: string, value: StoredRecord): Promise<void> {
    if (isListKey(key) || key === LOCK_STATE_KEY) throw new Error(`not a state key: ${key}`)
    await this.query('DELETE FROM agent_memory_state WHERE owner_id = $1 AND key = $2', [owner, key])
    await this.query('INSERT INTO agent_memory_state (owner_id, key, value) VALUES ($1, $2, $3::jsonb)', [owner, key, JSON.stringify(value)])
  }

  async delete(owner: string, key: string): Promise<void> {
    if (key === STORE_KEYS.audit) await this.query('DELETE FROM agent_memory_audit WHERE owner_id = $1', [owner])
    else if (key.startsWith(STORE_KEYS.sessionPrefix)) await this.query('DELETE FROM agent_memory_facts WHERE owner_id = $1 AND store = $2', [owner, key])
    else await this.query('DELETE FROM agent_memory_state WHERE owner_id = $1 AND key = $2', [owner, key])
  }

  async keys(owner: string): Promise<string[]> {
    const out = new Set<string>()
    for (const r of (await this.query('SELECT DISTINCT store FROM agent_memory_facts WHERE owner_id = $1', [owner])).rows) out.add(String(r.store))
    if ((await this.query('SELECT seq FROM agent_memory_audit WHERE owner_id = $1 LIMIT 1', [owner])).rows.length > 0) out.add(STORE_KEYS.audit)
    for (const r of (await this.query('SELECT key FROM agent_memory_state WHERE owner_id = $1', [owner])).rows) if (r.key !== LOCK_STATE_KEY) out.add(String(r.key))
    return [...out].sort()
  }

  /** Deletes everything stored for an owner (erasure; also what the tests clean up with). */
  async clearOwner(owner: string): Promise<void> {
    for (const table of ['agent_memory_facts', 'agent_memory_audit', 'agent_memory_state']) await this.query(`DELETE FROM ${table} WHERE owner_id = $1`, [owner])
  }

  async transaction<T>(owner: string, task: () => Promise<T>): Promise<T> {
    if (this.tx.getStore()) return task() // re-entrant: join the open transaction
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      // Create the owner's lock row on first use, then lock it: a second writer of this owner waits here until the first commits.
      await client.query("INSERT INTO agent_memory_state (owner_id, key, value) VALUES ($1, $2, '{}'::jsonb) ON CONFLICT DO NOTHING", [owner, LOCK_STATE_KEY])
      await client.query('SELECT owner_id FROM agent_memory_state WHERE owner_id = $1 AND key = $2 FOR UPDATE', [owner, LOCK_STATE_KEY])
      let result: T
      try {
        result = await this.tx.run(client, task)
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      }
      await client.query('COMMIT')
      return result
    } finally {
      client.release()
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

/**
 * Connects to Postgres with the `pg` package, which must be installed by the app that uses this store (it is an optional peer dependency
 * of this package). Pass `{ pool }` instead to use a pool you already own.
 */
export async function createPgMemoryStore(options: { connectionString: string } | { pool: PgPoolLike }): Promise<PgMemoryStore> {
  if ('pool' in options) return new PgMemoryStore(options.pool)
  const moduleName = 'pg'
  let mod: { default?: { Pool: new (config: { connectionString: string }) => PgPoolLike }; Pool?: new (config: { connectionString: string }) => PgPoolLike }
  try {
    mod = await import(/* @vite-ignore */ moduleName)
  } catch (err) {
    throw new Error(`The Postgres memory store needs the "pg" package (an optional peer dependency): install it, or pass an existing pool. ${(err as Error).message}`)
  }
  const Pool = mod.Pool ?? mod.default?.Pool
  if (!Pool) throw new Error('The "pg" package did not export a Pool')
  return new PgMemoryStore(new Pool({ connectionString: options.connectionString }))
}
