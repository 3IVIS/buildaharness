// The local store: one SQLite file, through Node's built-in driver.
import { DatabaseSync } from 'node:sqlite'
import type { Doc, Narrow, NewEntry, Query, Ranked, RecordStore, RemoveScope } from './store.js'
import type { TimelineEntry } from './types.js'
import { at, cosine, searchable } from './entry.js'
import { words } from './text.js'
import { MemoryError } from './errors.js'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS record (
  rid INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  agent_id TEXT,
  conversation_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  tool TEXT,
  outcome TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  UNIQUE (user_id, id)
);
CREATE VIRTUAL TABLE IF NOT EXISTS record_text USING fts5(body);
CREATE TABLE IF NOT EXISTS record_vector (
  rid INTEGER NOT NULL,
  model TEXT NOT NULL,
  vector BLOB NOT NULL,
  PRIMARY KEY (rid, model)
);
-- By user, in the order stored: lets a scan of the newest entries stop early.
CREATE INDEX IF NOT EXISTS record_newest ON record (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS record_conversation ON record (user_id, conversation_id, seq);
CREATE INDEX IF NOT EXISTS record_time ON record (user_id, at, conversation_id, seq);
CREATE INDEX IF NOT EXISTS record_actions ON record (user_id, tool, at) WHERE kind = 'action';
CREATE TABLE IF NOT EXISTS doc (
  did INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  a TEXT,
  b TEXT,
  text TEXT,
  data TEXT NOT NULL,
  UNIQUE (user_id, collection, id)
);
CREATE INDEX IF NOT EXISTS doc_a ON doc (user_id, collection, a, id);
CREATE INDEX IF NOT EXISTS doc_b ON doc (user_id, collection, b, id);
CREATE VIRTUAL TABLE IF NOT EXISTS doc_text USING fts5(body);
CREATE TABLE IF NOT EXISTS doc_vector (
  did INTEGER PRIMARY KEY,
  model TEXT NOT NULL,
  vector BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS conversation (
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);
`

/** Meaning search over the record compares with this many of the newest entries; older ones are found by their words. */
export const VECTOR_SCAN = 20_000
/** The layout of the file. A release that changes it raises this and upgrades older files. */
export const SCHEMA_VERSION = 1
/** A query word in more than this share of entries says too little to be worth ranking them all. */
const COMMON = 0.05
const COMMON_AT_LEAST = 5_000

const floats = (blob: unknown): Float32Array => {
  const bytes = blob as Uint8Array
  // A view needs an aligned start; copy only when it is not.
  return bytes.byteOffset % 4 === 0 ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4) : new Float32Array(bytes.slice().buffer)
}

export class SqliteStore implements RecordStore {
  private readonly db: DatabaseSync

  constructor(
    path: string,
    private readonly options: { vectorScan?: number } = {},
  ) {
    this.db = new DatabaseSync(path)
    // secure_delete overwrites removed rows, so erased text does not stay in the file.
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')
    const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version)
    if (version > SCHEMA_VERSION) {
      this.db.close()
      throw new MemoryError('NotSupported', `this file was written by a newer version (layout ${version}); update the package`)
    }
    this.db.exec(SCHEMA)
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    this.db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS record_words USING fts5vocab(record_text, 'row')")
    // The same for the word index, which otherwise keeps removed words until it next merges.
    this.db.exec("INSERT INTO record_text (record_text, rank) VALUES ('secure-delete', 1)")
    this.db.exec("INSERT INTO doc_text (doc_text, rank) VALUES ('secure-delete', 1)")
  }

  private write<T>(task: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = task()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private insert(entry: TimelineEntry): number {
    const action = entry.kind === 'action' ? entry : undefined
    const result = this.db
      .prepare('INSERT OR IGNORE INTO record (user_id, id, agent_id, conversation_id, seq, kind, at, tool, outcome, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.scope.userId, entry.id, entry.scope.agentId ?? null, entry.conversationId, entry.seq, entry.kind, at(entry), action?.tool ?? null, action?.outcome ?? null, JSON.stringify(entry))
    if (result.changes) {
      this.db.prepare('INSERT INTO record_text (rowid, body) VALUES (?, ?)').run(result.lastInsertRowid, words(searchable(entry)).join(' '))
    }
    return Number(result.changes)
  }

  private setLast(userId: string, conversationId: string, seq: number): void {
    this.db
      .prepare('INSERT INTO conversation (user_id, conversation_id, last_seq) VALUES (?, ?, ?) ON CONFLICT (user_id, conversation_id) DO UPDATE SET last_seq = max(last_seq, excluded.last_seq)')
      .run(userId, conversationId, seq)
  }

  async append(entries: readonly NewEntry[]): Promise<TimelineEntry[]> {
    return this.write(() => {
      const stored: TimelineEntry[] = []
      const exists = this.db.prepare('SELECT 1 FROM record WHERE user_id = ? AND id = ?')
      const last = this.db.prepare('SELECT last_seq FROM conversation WHERE user_id = ? AND conversation_id = ?')
      for (const entry of entries) {
        const { userId } = entry.scope
        if (exists.get(userId, entry.id)) continue
        const seq = Number(last.get(userId, entry.conversationId)?.last_seq ?? 0) + 1
        const full = { ...entry, seq } as TimelineEntry
        this.insert(full)
        this.setLast(userId, entry.conversationId, seq)
        stored.push(full)
      }
      return stored
    })
  }

  private deleteEntry(userId: string, id: string): void {
    const those = 'SELECT rid FROM record WHERE user_id = ? AND id = ?'
    this.db.prepare(`DELETE FROM record_text WHERE rowid IN (${those})`).run(userId, id)
    this.db.prepare(`DELETE FROM record_vector WHERE rid IN (${those})`).run(userId, id)
    this.db.prepare('DELETE FROM record WHERE user_id = ? AND id = ?').run(userId, id)
  }

  async restore(entries: readonly TimelineEntry[], options: { replace?: boolean } = {}): Promise<number> {
    const added = this.write(() => {
      let added = 0
      for (const entry of entries) {
        if (options.replace) this.deleteEntry(entry.scope.userId, entry.id)
        if (this.insert(entry) === 0) continue
        this.setLast(entry.scope.userId, entry.conversationId, entry.seq)
        added++
      }
      return added
    })
    // What was replaced must not linger in the log.
    if (options.replace) this.emptyLog()
    return added
  }

  async get(userId: string, id: string): Promise<TimelineEntry | undefined> {
    const row = this.db.prepare('SELECT data FROM record WHERE user_id = ? AND id = ?').get(userId, id)
    return row ? (JSON.parse(row.data as string) as TimelineEntry) : undefined
  }

  private narrowed(q: Narrow): { where: string[]; values: (string | number)[] } {
    const where = ['r.user_id = ?', 'r.hidden = 0']
    const values: (string | number)[] = [q.userId]
    const add = (clause: string, value: string | number | undefined): void => {
      if (value === undefined) return
      where.push(clause)
      values.push(value)
    }
    add('r.agent_id = ?', q.agentId)
    add('r.conversation_id = ?', q.conversationId)
    add('r.conversation_id <> ?', q.notConversationId)
    add('r.kind = ?', q.kind)
    add('r.tool = ?', q.tool)
    add('r.outcome = ?', q.outcome)
    add('r.at >= ?', q.since)
    add('r.at <= ?', q.until)
    return { where, values }
  }

  async query(q: Query): Promise<TimelineEntry[]> {
    const { where, values } = this.narrowed(q)
    if (q.after) {
      if (q.conversationId !== undefined) {
        where.push('r.seq > ?')
        values.push(q.after.seq)
      } else {
        where.push('(r.at, r.conversation_id, r.seq) > (?, ?, ?)')
        values.push(q.after.at, q.after.conversationId, q.after.seq)
      }
    }
    const order = q.conversationId !== undefined ? 'r.seq' : 'r.at, r.conversation_id, r.seq'
    const rows = this.db.prepare(`SELECT r.data FROM record r WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`).all(...values, q.limit)
    return rows.map((row) => JSON.parse(row.data as string) as TimelineEntry)
  }

  /** The query words worth ranking by: without the very common ones, unless nothing else is left. */
  private telling(query: string[]): string[] {
    const total = Number(this.db.prepare('SELECT count(*) AS n FROM record').get()!.n)
    const limit = Math.max(COMMON_AT_LEAST, total * COMMON)
    const count = this.db.prepare('SELECT doc FROM record_words WHERE term = ?')
    const rare = query.filter((w) => Number(count.get(w)?.doc ?? 0) <= limit)
    return rare.length > 0 ? rare : query
  }

  async matchWords(narrow: Narrow, query: readonly string[], limit: number): Promise<Ranked[]> {
    if (query.length === 0) return []
    // Each word as a quoted string, so that nothing in it is read as search syntax.
    const match = this.telling([...new Set(query)]).map((w) => `"${w.replaceAll('"', '""')}"`).join(' OR ')
    const { where, values } = this.narrowed(narrow)
    const rows = this.db
      .prepare(`SELECT r.data, bm25(record_text) AS rank FROM record_text JOIN record r ON r.rid = record_text.rowid WHERE record_text MATCH ? AND ${where.join(' AND ')} ORDER BY rank LIMIT ?`)
      .all(match, ...values, limit)
    return rows.map((row) => ({ entry: JSON.parse(row.data as string) as TimelineEntry, score: -Number(row.rank) }))
  }

  async putVectors(userId: string, model: string, vectors: readonly { id: string; vector: readonly number[] }[]): Promise<void> {
    this.write(() => {
      const find = this.db.prepare('SELECT rid FROM record WHERE user_id = ? AND id = ?')
      const put = this.db.prepare('INSERT OR REPLACE INTO record_vector (rid, model, vector) VALUES (?, ?, ?)')
      for (const { id, vector } of vectors) {
        const row = find.get(userId, id)
        if (row) put.run(Number(row.rid), model, new Uint8Array(Float32Array.from(vector).buffer))
      }
    })
  }

  /** Exact comparison with the newest entries that fit, up to the scan limit. */
  async nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]> {
    const { where, values } = this.narrowed(narrow)
    const statement = this.db.prepare(`SELECT r.rid AS rid, v.vector AS vector FROM record r ${narrow.conversationId === undefined ? 'INDEXED BY record_newest' : ''} CROSS JOIN record_vector v ON v.rid = r.rid AND v.model = ? WHERE ${where.join(' AND ')} ORDER BY r.rid DESC LIMIT ?`)
    const wanted = Float32Array.from(vector)
    const best: { rid: number; score: number }[] = []
    for (const row of statement.all(model, ...values, this.options.vectorScan ?? VECTOR_SCAN)) {
      const score = cosine(wanted, floats(row.vector))
      if (best.length === limit && score <= best[limit - 1]!.score) continue
      best.push({ rid: Number(row.rid), score })
      best.sort((a, b) => b.score - a.score)
      if (best.length > limit) best.pop()
    }
    const data = this.db.prepare('SELECT data FROM record WHERE rid = ?')
    return best.map(({ rid, score }) => ({ entry: JSON.parse(data.get(rid)!.data as string) as TimelineEntry, score }))
  }

  async withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]> {
    const rows = this.db
      .prepare('SELECT r.data FROM record r LEFT JOIN record_vector v ON v.rid = r.rid AND v.model = ? WHERE r.user_id = ? AND v.rid IS NULL ORDER BY r.rid LIMIT ?')
      .all(model, userId, limit)
    return rows.map((row) => JSON.parse(row.data as string) as TimelineEntry)
  }

  async remove(scope: RemoveScope, options: { erase?: boolean } = {}): Promise<number> {
    const where = ['user_id = ?']
    const values = [scope.userId]
    if (scope.conversationId !== undefined) {
      where.push('conversation_id = ?')
      values.push(scope.conversationId)
    }
    const counters = { where: where.join(' AND '), values: [...values] }
    if (scope.agentId !== undefined) {
      where.push('agent_id = ?')
      values.push(scope.agentId)
    }
    const removed = this.write(() => {
      const those = `SELECT rid FROM record WHERE ${where.join(' AND ')}`
      this.db.prepare(`DELETE FROM record_text WHERE rowid IN (${those})`).run(...values)
      this.db.prepare(`DELETE FROM record_vector WHERE rid IN (${those})`).run(...values)
      const changes = this.db.prepare(`DELETE FROM record WHERE ${where.join(' AND ')}`).run(...values).changes
      if (scope.agentId === undefined) this.db.prepare(`DELETE FROM conversation WHERE ${counters.where}`).run(...counters.values)
      return Number(changes)
    })
    if (scope.agentId === undefined && scope.conversationId === undefined) this.write(() => this.dropDocs('user_id = ?', [scope.userId]))
    if (options.erase) this.emptyLog()
    return removed
  }

  /** The write-ahead log still holds the old pages until it is folded back and emptied. */
  private emptyLog(): void {
    if (this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) {
      throw new MemoryError('VersionConflict', 'removed, but another process is reading the file, so the erased text may still be in its log: try again')
    }
  }

  private dropDocs(where: string, values: string[]): void {
    const those = `SELECT did FROM doc WHERE ${where}`
    this.db.prepare(`DELETE FROM doc_text WHERE rowid IN (${those})`).run(...values)
    this.db.prepare(`DELETE FROM doc_vector WHERE did IN (${those})`).run(...values)
    this.db.prepare(`DELETE FROM doc WHERE ${where}`).run(...values)
  }

  async commit(userId: string, puts: readonly Doc[], removes: readonly Pick<Doc, 'collection' | 'id'>[] = []): Promise<void> {
    this.write(() => {
      for (const { collection, id } of removes) this.dropDocs('user_id = ? AND collection = ? AND id = ?', [userId, collection, id])
      const find = this.db.prepare('SELECT did, text FROM doc WHERE user_id = ? AND collection = ? AND id = ?')
      const keep = this.db.prepare('UPDATE doc SET a = ?, b = ?, data = ? WHERE did = ?')
      const put = this.db.prepare('INSERT INTO doc (user_id, collection, id, a, b, text, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      const index = this.db.prepare('INSERT INTO doc_text (rowid, body) VALUES (?, ?)')
      for (const d of puts) {
        const old = find.get(userId, d.collection, d.id)
        if (old && old.text === (d.text ?? null)) {
          keep.run(d.a ?? null, d.b ?? null, JSON.stringify(d.data), Number(old.did))
          continue
        }
        if (old) this.dropDocs('user_id = ? AND collection = ? AND id = ?', [userId, d.collection, d.id])
        const { lastInsertRowid } = put.run(userId, d.collection, d.id, d.a ?? null, d.b ?? null, d.text ?? null, JSON.stringify(d.data))
        if (d.text) index.run(lastInsertRowid, words(d.text).join(' '))
      }
    })
  }

  private toDoc(row: Record<string, unknown>): Doc {
    return {
      collection: row.collection as Doc['collection'],
      id: row.id as string,
      ...(row.a !== null && { a: row.a as string }),
      ...(row.b !== null && { b: row.b as string }),
      ...(row.text !== null && { text: row.text as string }),
      data: JSON.parse(row.data as string),
    }
  }

  async doc(userId: string, collection: Doc['collection'], id: string): Promise<Doc | undefined> {
    const row = this.db.prepare('SELECT * FROM doc WHERE user_id = ? AND collection = ? AND id = ?').get(userId, collection, id)
    return row ? this.toDoc(row) : undefined
  }

  async docs(userId: string, collection: Doc['collection'], o: { a?: string; b?: string; after?: string; limit: number }): Promise<Doc[]> {
    const where = ['user_id = ?', 'collection = ?']
    const values: string[] = [userId, collection]
    for (const [clause, value] of [['a = ?', o.a], ['b = ?', o.b], ['id > ?', o.after]] as const) {
      if (value === undefined) continue
      where.push(clause)
      values.push(value)
    }
    return this.db.prepare(`SELECT * FROM doc WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`).all(...values, o.limit).map((row) => this.toDoc(row))
  }

  async matchDocs(userId: string, collection: Doc['collection'], query: readonly string[], limit: number): Promise<{ doc: Doc; score: number }[]> {
    if (query.length === 0) return []
    const match = [...new Set(query)].map((w) => `"${w.replaceAll('"', '""')}"`).join(' OR ')
    return this.db
      .prepare('SELECT d.*, bm25(doc_text) AS rank FROM doc_text JOIN doc d ON d.did = doc_text.rowid WHERE doc_text MATCH ? AND d.user_id = ? AND d.collection = ? ORDER BY rank LIMIT ?')
      .all(match, userId, collection, limit)
      .map((row) => ({ doc: this.toDoc(row), score: -Number(row.rank) }))
  }

  async putDocVector(userId: string, collection: Doc['collection'], id: string, model: string, vector: readonly number[]): Promise<void> {
    const row = this.db.prepare('SELECT did FROM doc WHERE user_id = ? AND collection = ? AND id = ?').get(userId, collection, id)
    if (row) this.db.prepare('INSERT OR REPLACE INTO doc_vector (did, model, vector) VALUES (?, ?, ?)').run(Number(row.did), model, new Uint8Array(Float32Array.from(vector).buffer))
  }

  /** Exact comparison with every record of the collection; only the best are read in full. */
  async nearestDocs(userId: string, collection: Doc['collection'], model: string, vector: readonly number[], limit: number): Promise<{ doc: Doc; score: number }[]> {
    const wanted = Float32Array.from(vector)
    const rows = this.db
      .prepare('SELECT d.did AS did, v.vector AS vector FROM doc d JOIN doc_vector v ON v.did = d.did AND v.model = ? WHERE d.user_id = ? AND d.collection = ?')
      .all(model, userId, collection)
    const full = this.db.prepare('SELECT * FROM doc WHERE did = ?')
    return rows
      .map((row) => ({ did: Number(row.did), score: cosine(wanted, floats(row.vector)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ did, score }) => ({ doc: this.toDoc(full.get(did)!), score }))
  }

  async hide(userId: string, ids: readonly string[], hidden: boolean): Promise<void> {
    this.write(() => {
      const set = this.db.prepare('UPDATE record SET hidden = ? WHERE user_id = ? AND id = ?')
      for (const id of ids) set.run(hidden ? 1 : 0, userId, id)
    })
  }

  async removeEntries(userId: string, ids: readonly string[], options: { erase?: boolean } = {}): Promise<void> {
    this.write(() => {
      for (const id of ids) this.deleteEntry(userId, id)
    })
    if (options.erase) this.emptyLog()
  }

  async close(): Promise<void> {
    this.db.close()
  }
}
