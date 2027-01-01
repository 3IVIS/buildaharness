// The server store: the same port on Postgres. One database can be written by several processes at once.
//
// `erase` removes the rows, but Postgres does not overwrite them: the bytes stay in its files and write-ahead log until it
// reuses the space, and in any backup. The SQLite store does overwrite them.
import type { Pool, PoolClient } from 'pg'
import { at, bm25, cosine, searchable } from './entry.js'
import type { Doc, Narrow, NewEntry, Query, Ranked, RecordStore, RemoveScope } from './store.js'
import { words } from './text.js'
import type { TimelineEntry } from './types.js'

/** Word matches ranked per search: those matching most of the query first, then the newest. */
const CANDIDATES = 2000

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_record (
  rid bigserial PRIMARY KEY, user_id text NOT NULL, id text NOT NULL, agent_id text, conversation_id text NOT NULL, seq integer NOT NULL,
  kind text NOT NULL, at text COLLATE "C" NOT NULL, tool text, outcome text, hidden boolean NOT NULL DEFAULT false, words text[] NOT NULL, data text NOT NULL,
  UNIQUE (user_id, id), UNIQUE (user_id, conversation_id, seq)
);
CREATE INDEX IF NOT EXISTS memory_record_time ON memory_record (user_id, at, conversation_id, seq);
CREATE INDEX IF NOT EXISTS memory_record_newest ON memory_record (user_id, rid);
CREATE INDEX IF NOT EXISTS memory_record_words ON memory_record USING gin (words);
CREATE TABLE IF NOT EXISTS memory_record_vector (
  rid bigint NOT NULL REFERENCES memory_record (rid) ON DELETE CASCADE, model text NOT NULL, vector bytea NOT NULL, PRIMARY KEY (rid, model)
);
CREATE TABLE IF NOT EXISTS memory_conversation (user_id text NOT NULL, conversation_id text NOT NULL, last_seq integer NOT NULL, PRIMARY KEY (user_id, conversation_id));
CREATE TABLE IF NOT EXISTS memory_doc (
  did bigserial PRIMARY KEY, user_id text NOT NULL, collection text NOT NULL, id text COLLATE "C" NOT NULL, a text, b text, text text, words text[] NOT NULL, data text NOT NULL,
  UNIQUE (user_id, collection, id)
);
CREATE INDEX IF NOT EXISTS memory_doc_a ON memory_doc (user_id, collection, a, id);
CREATE INDEX IF NOT EXISTS memory_doc_b ON memory_doc (user_id, collection, b, id);
CREATE INDEX IF NOT EXISTS memory_doc_words ON memory_doc USING gin (words);
CREATE TABLE IF NOT EXISTS memory_doc_vector (did bigint PRIMARY KEY REFERENCES memory_doc (did) ON DELETE CASCADE, model text NOT NULL, vector bytea NOT NULL);
`

const blob = (vector: readonly number[]): Buffer => Buffer.from(Float32Array.from(vector).buffer)
const floats = (bytes: Buffer): Float32Array => new Float32Array(new Uint8Array(bytes).buffer)
const parse = (row: { data: string }): TimelineEntry => JSON.parse(row.data) as TimelineEntry

class Params {
  readonly values: unknown[] = []
  add(value: unknown): string {
    this.values.push(value)
    return `$${this.values.length}`
  }
}

function narrowed(q: Narrow, p: Params): string[] {
  const where = [`r.user_id = ${p.add(q.userId)}`, 'NOT r.hidden']
  const add = (clause: string, value: string | undefined): void => {
    if (value !== undefined) where.push(`${clause} ${p.add(value)}`)
  }
  add('r.agent_id =', q.agentId)
  add('r.conversation_id =', q.conversationId)
  add('r.conversation_id <>', q.notConversationId)
  add('r.kind =', q.kind)
  add('r.tool =', q.tool)
  add('r.outcome =', q.outcome)
  add('r.at >=', q.since)
  add('r.at <=', q.until)
  return where
}

function toDoc(row: { collection: string; id: string; a: string | null; b: string | null; text: string | null; data: string }): Doc {
  return {
    collection: row.collection as Doc['collection'],
    id: row.id,
    ...(row.a !== null && { a: row.a }),
    ...(row.b !== null && { b: row.b }),
    ...(row.text !== null && { text: row.text }),
    data: JSON.parse(row.data),
  }
}

export class PostgresStore implements RecordStore {
  private ready?: Promise<void>

  /** The pool is the host's: `close` ends it. */
  constructor(private readonly pool: Pool) {}

  private init(): Promise<void> {
    this.ready ??= this.transaction(async (db) => {
      // One process at a time creates the tables.
      await db.query("SELECT pg_advisory_xact_lock(hashtext('buildaharness-memory-schema'))")
      await db.query(SCHEMA)
    }).catch((error) => {
      this.ready = undefined
      throw error
    })
    return this.ready
  }

  private async transaction<T>(task: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect()
    try {
      await db.query('BEGIN')
      const result = await task(db)
      await db.query('COMMIT')
      return result
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally {
      db.release()
    }
  }

  private async rows<T = any>(sql: string, values: unknown[] = []): Promise<T[]> {
    await this.init()
    return (await this.pool.query(sql, values)).rows as T[]
  }

  private async write<T>(task: (db: PoolClient) => Promise<T>): Promise<T> {
    await this.init()
    return this.transaction(task)
  }

  private async insert(db: PoolClient, entry: TimelineEntry): Promise<boolean> {
    const action = entry.kind === 'action' ? entry : undefined
    const result = await db.query(
      'INSERT INTO memory_record (user_id, id, agent_id, conversation_id, seq, kind, at, tool, outcome, words, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING',
      [entry.scope.userId, entry.id, entry.scope.agentId ?? null, entry.conversationId, entry.seq, entry.kind, at(entry), action?.tool ?? null, action?.outcome ?? null, words(searchable(entry)), JSON.stringify(entry)],
    )
    return result.rowCount === 1
  }

  async append(entries: readonly NewEntry[]): Promise<TimelineEntry[]> {
    return this.write(async (db) => {
      const stored: TimelineEntry[] = []
      for (const entry of entries) {
        const { userId } = entry.scope
        // Takes the conversation's row lock, so numbers are given one writer at a time.
        const counter = await db.query(
          'INSERT INTO memory_conversation (user_id, conversation_id, last_seq) VALUES ($1,$2,0) ON CONFLICT (user_id, conversation_id) DO UPDATE SET last_seq = memory_conversation.last_seq RETURNING last_seq',
          [userId, entry.conversationId],
        )
        if ((await db.query('SELECT 1 FROM memory_record WHERE user_id = $1 AND id = $2', [userId, entry.id])).rowCount) continue
        const full = { ...entry, seq: counter.rows[0].last_seq + 1 } as TimelineEntry
        if (!(await this.insert(db, full))) continue
        await db.query('UPDATE memory_conversation SET last_seq = $3 WHERE user_id = $1 AND conversation_id = $2', [userId, entry.conversationId, full.seq])
        stored.push(full)
      }
      return stored
    })
  }

  async restore(entries: readonly TimelineEntry[], options: { replace?: boolean } = {}): Promise<number> {
    return this.write(async (db) => {
      let added = 0
      for (const entry of entries) {
        if (options.replace) await db.query('DELETE FROM memory_record WHERE user_id = $1 AND id = $2', [entry.scope.userId, entry.id])
        if (!(await this.insert(db, entry))) continue
        await db.query(
          'INSERT INTO memory_conversation (user_id, conversation_id, last_seq) VALUES ($1,$2,$3) ON CONFLICT (user_id, conversation_id) DO UPDATE SET last_seq = greatest(memory_conversation.last_seq, excluded.last_seq)',
          [entry.scope.userId, entry.conversationId, entry.seq],
        )
        added++
      }
      return added
    })
  }

  async get(userId: string, id: string): Promise<TimelineEntry | undefined> {
    const [row] = await this.rows('SELECT data FROM memory_record WHERE user_id = $1 AND id = $2', [userId, id])
    return row && parse(row)
  }

  async query(q: Query): Promise<TimelineEntry[]> {
    const p = new Params()
    const where = narrowed(q, p)
    if (q.after) {
      if (q.conversationId !== undefined) where.push(`r.seq > ${p.add(q.after.seq)}`)
      else where.push(`(r.at, r.conversation_id, r.seq) > (${p.add(q.after.at)}, ${p.add(q.after.conversationId)}, ${p.add(q.after.seq)})`)
    }
    const order = q.conversationId !== undefined ? 'r.seq' : 'r.at, r.conversation_id, r.seq'
    return (await this.rows(`SELECT r.data FROM memory_record r WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${p.add(q.limit)}`, p.values)).map(parse)
  }

  async matchWords(narrow: Narrow, query: readonly string[], limit: number): Promise<Ranked[]> {
    if (query.length === 0) return []
    const p = new Params()
    const where = narrowed(narrow, p)
    const wanted = p.add([...new Set(query)])
    const found = await this.rows<{ data: string; words: string[] }>(
      `SELECT r.data, r.words FROM memory_record r WHERE ${where.join(' AND ')} AND r.words && ${wanted}::text[]
       ORDER BY (SELECT count(*) FROM unnest(${wanted}::text[]) q WHERE q = ANY (r.words)) DESC, r.rid DESC LIMIT ${p.add(CANDIDATES)}`,
      p.values,
    )
    const scores = bm25(found.map((row) => row.words), query)
    return found.map((row, i) => ({ entry: parse(row), score: scores[i]! })).sort((a, b) => b.score - a.score).slice(0, limit)
  }

  async putVectors(userId: string, model: string, vectors: readonly { id: string; vector: readonly number[] }[]): Promise<void> {
    await this.write(async (db) => {
      for (const { id, vector } of vectors) {
        await db.query(
          'INSERT INTO memory_record_vector (rid, model, vector) SELECT rid, $3, $4 FROM memory_record WHERE user_id = $1 AND id = $2 ON CONFLICT (rid, model) DO UPDATE SET vector = excluded.vector',
          [userId, id, model, blob(vector)],
        )
      }
    })
  }

  async nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]> {
    const p = new Params()
    const where = narrowed(narrow, p)
    const rows = await this.rows<{ rid: string; vector: Buffer }>(
      `SELECT r.rid, v.vector FROM memory_record r JOIN memory_record_vector v ON v.rid = r.rid AND v.model = ${p.add(model)} WHERE ${where.join(' AND ')} ORDER BY r.rid DESC LIMIT ${p.add(20_000)}`,
      p.values,
    )
    const wanted = Float32Array.from(vector)
    const best = rows.map((row) => ({ rid: row.rid, score: cosine(wanted, floats(row.vector)) })).sort((a, b) => b.score - a.score).slice(0, limit)
    const full = await this.rows<{ rid: string; data: string }>('SELECT rid, data FROM memory_record WHERE rid = ANY ($1::bigint[])', [best.map((b) => b.rid)])
    const byId = new Map(full.map((row) => [row.rid, parse(row)]))
    return best.map(({ rid, score }) => ({ entry: byId.get(rid)!, score }))
  }

  async withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]> {
    const rows = await this.rows(
      'SELECT r.data FROM memory_record r LEFT JOIN memory_record_vector v ON v.rid = r.rid AND v.model = $2 WHERE r.user_id = $1 AND v.rid IS NULL ORDER BY r.rid LIMIT $3',
      [userId, model, limit],
    )
    return rows.map(parse)
  }

  async commit(userId: string, puts: readonly Doc[], removes: readonly Pick<Doc, 'collection' | 'id'>[] = []): Promise<void> {
    await this.write(async (db) => {
      for (const { collection, id } of removes) await db.query('DELETE FROM memory_doc WHERE user_id = $1 AND collection = $2 AND id = $3', [userId, collection, id])
      for (const d of puts) {
        // A vector belongs to the words it was made from.
        await db.query(
          'DELETE FROM memory_doc_vector WHERE did IN (SELECT did FROM memory_doc WHERE user_id = $1 AND collection = $2 AND id = $3 AND text IS DISTINCT FROM $4)',
          [userId, d.collection, d.id, d.text ?? null],
        )
        await db.query(
          `INSERT INTO memory_doc (user_id, collection, id, a, b, text, words, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (user_id, collection, id) DO UPDATE SET a = excluded.a, b = excluded.b, text = excluded.text, words = excluded.words, data = excluded.data`,
          [userId, d.collection, d.id, d.a ?? null, d.b ?? null, d.text ?? null, d.text ? words(d.text) : [], JSON.stringify(d.data)],
        )
      }
    })
  }

  async doc(userId: string, collection: Doc['collection'], id: string): Promise<Doc | undefined> {
    const [row] = await this.rows('SELECT * FROM memory_doc WHERE user_id = $1 AND collection = $2 AND id = $3', [userId, collection, id])
    return row && toDoc(row)
  }

  async docs(userId: string, collection: Doc['collection'], o: { a?: string; b?: string; after?: string; limit: number }): Promise<Doc[]> {
    const p = new Params()
    const where = [`user_id = ${p.add(userId)}`, `collection = ${p.add(collection)}`]
    if (o.a !== undefined) where.push(`a = ${p.add(o.a)}`)
    if (o.b !== undefined) where.push(`b = ${p.add(o.b)}`)
    if (o.after !== undefined) where.push(`id > ${p.add(o.after)}`)
    return (await this.rows(`SELECT * FROM memory_doc WHERE ${where.join(' AND ')} ORDER BY id LIMIT ${p.add(o.limit)}`, p.values)).map(toDoc)
  }

  async matchDocs(userId: string, collection: Doc['collection'], query: readonly string[], limit: number): Promise<{ doc: Doc; score: number }[]> {
    if (query.length === 0) return []
    const found = await this.rows(
      `SELECT * FROM memory_doc d WHERE user_id = $1 AND collection = $2 AND words && $3::text[]
       ORDER BY (SELECT count(*) FROM unnest($3::text[]) q WHERE q = ANY (d.words)) DESC, did DESC LIMIT $4`,
      [userId, collection, [...new Set(query)], CANDIDATES],
    )
    const scores = bm25(found.map((row) => row.words as string[]), query)
    return found.map((row, i) => ({ doc: toDoc(row), score: scores[i]! })).sort((a, b) => b.score - a.score).slice(0, limit)
  }

  async putDocVector(userId: string, collection: Doc['collection'], id: string, model: string, vector: readonly number[]): Promise<void> {
    await this.rows(
      'INSERT INTO memory_doc_vector (did, model, vector) SELECT did, $4, $5 FROM memory_doc WHERE user_id = $1 AND collection = $2 AND id = $3 ON CONFLICT (did) DO UPDATE SET model = excluded.model, vector = excluded.vector',
      [userId, collection, id, model, blob(vector)],
    )
  }

  async nearestDocs(userId: string, collection: Doc['collection'], model: string, vector: readonly number[], limit: number): Promise<{ doc: Doc; score: number }[]> {
    const rows = await this.rows<{ did: string; vector: Buffer }>(
      'SELECT d.did, v.vector FROM memory_doc d JOIN memory_doc_vector v ON v.did = d.did AND v.model = $1 WHERE d.user_id = $2 AND d.collection = $3',
      [model, userId, collection],
    )
    const wanted = Float32Array.from(vector)
    const best = rows.map((row) => ({ did: row.did, score: cosine(wanted, floats(row.vector)) })).sort((a, b) => b.score - a.score).slice(0, limit)
    const full = await this.rows('SELECT * FROM memory_doc WHERE did = ANY ($1::bigint[])', [best.map((b) => b.did)])
    const byId = new Map(full.map((row) => [row.did as string, toDoc(row)]))
    return best.map(({ did, score }) => ({ doc: byId.get(did)!, score }))
  }

  async hide(userId: string, ids: readonly string[], hidden: boolean): Promise<void> {
    await this.rows('UPDATE memory_record SET hidden = $3 WHERE user_id = $1 AND id = ANY ($2::text[])', [userId, [...ids], hidden])
  }

  async removeEntries(userId: string, ids: readonly string[]): Promise<void> {
    await this.rows('DELETE FROM memory_record WHERE user_id = $1 AND id = ANY ($2::text[])', [userId, [...ids]])
  }

  async remove(scope: RemoveScope): Promise<number> {
    return this.write(async (db) => {
      const p = new Params()
      const where = [`user_id = ${p.add(scope.userId)}`]
      if (scope.conversationId !== undefined) where.push(`conversation_id = ${p.add(scope.conversationId)}`)
      const counters = { where: where.join(' AND '), values: [...p.values] }
      if (scope.agentId !== undefined) where.push(`agent_id = ${p.add(scope.agentId)}`)
      const removed = (await db.query(`DELETE FROM memory_record WHERE ${where.join(' AND ')}`, p.values)).rowCount ?? 0
      if (scope.agentId === undefined) await db.query(`DELETE FROM memory_conversation WHERE ${counters.where}`, counters.values)
      if (scope.agentId === undefined && scope.conversationId === undefined) await db.query('DELETE FROM memory_doc WHERE user_id = $1', [scope.userId])
      return removed
    })
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
