// The local store: one SQLite file, through Node's built-in driver.
import { DatabaseSync } from 'node:sqlite'
import type { Narrow, NewEntry, Query, Ranked, RecordStore, RemoveScope } from './store.js'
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
CREATE UNIQUE INDEX IF NOT EXISTS record_conversation ON record (user_id, conversation_id, seq);
CREATE INDEX IF NOT EXISTS record_time ON record (user_id, at, conversation_id, seq);
CREATE INDEX IF NOT EXISTS record_actions ON record (user_id, tool, at) WHERE kind = 'action';
CREATE TABLE IF NOT EXISTS conversation (
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);
`

export class SqliteStore implements RecordStore {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    // secure_delete overwrites removed rows, so erased text does not stay in the file.
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')
    this.db.exec(SCHEMA)
    // The same for the word index, which otherwise keeps removed words until it next merges.
    this.db.exec("INSERT INTO record_text (record_text, rank) VALUES ('secure-delete', 1)")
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

  async restore(entries: readonly TimelineEntry[]): Promise<number> {
    return this.write(() => {
      let added = 0
      for (const entry of entries) {
        if (this.insert(entry) === 0) continue
        this.setLast(entry.scope.userId, entry.conversationId, entry.seq)
        added++
      }
      return added
    })
  }

  async get(userId: string, id: string): Promise<TimelineEntry | undefined> {
    const row = this.db.prepare('SELECT data FROM record WHERE user_id = ? AND id = ?').get(userId, id)
    return row ? (JSON.parse(row.data as string) as TimelineEntry) : undefined
  }

  private narrowed(q: Narrow): { where: string[]; values: (string | number)[] } {
    const where = ['r.user_id = ?']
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

  async matchWords(narrow: Narrow, query: readonly string[], limit: number): Promise<Ranked[]> {
    if (query.length === 0) return []
    // Each word as a quoted string, so that nothing in it is read as search syntax.
    const match = [...new Set(query)].map((w) => `"${w.replaceAll('"', '""')}"`).join(' OR ')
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

  /** Compares with every vector of the narrowed set. Exact; whether large users need an index is decided by measuring. */
  async nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]> {
    const { where, values } = this.narrowed(narrow)
    const statement = this.db.prepare(`SELECT r.rid, v.vector FROM record r JOIN record_vector v ON v.rid = r.rid AND v.model = ? WHERE ${where.join(' AND ')}`)
    const best: { rid: number; score: number }[] = []
    for (const row of statement.iterate(model, ...values)) {
      const bytes = row.vector as Uint8Array
      const score = cosine(vector, [...new Float32Array(bytes.slice().buffer)])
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
    // The write-ahead log still holds the old pages until it is folded back and emptied.
    if (options.erase && this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) {
      throw new MemoryError('VersionConflict', 'removed, but another process is reading the file, so the erased text may still be in its log: try again')
    }
    return removed
  }

  async close(): Promise<void> {
    this.db.close()
  }
}
