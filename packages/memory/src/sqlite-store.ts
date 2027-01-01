// The local store: one SQLite file, through Node's built-in driver.
import { DatabaseSync } from 'node:sqlite'
import type { NewEntry, Query, RecordStore, RemoveScope } from './store.js'
import type { TimelineEntry } from './types.js'
import { at } from './in-memory-store.js'
import { MemoryError } from './errors.js'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS record (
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
  PRIMARY KEY (user_id, id)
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

  async query(q: Query): Promise<TimelineEntry[]> {
    const where = ['user_id = ?']
    const values: (string | number)[] = [q.userId]
    const add = (clause: string, value: string | number | undefined): void => {
      if (value === undefined) return
      where.push(clause)
      values.push(value)
    }
    add('agent_id = ?', q.agentId)
    add('conversation_id = ?', q.conversationId)
    add('kind = ?', q.kind)
    add('tool = ?', q.tool)
    add('outcome = ?', q.outcome)
    add('at >= ?', q.since)
    add('at <= ?', q.until)
    if (q.after) {
      if (q.conversationId !== undefined) add('seq > ?', q.after.seq)
      else {
        where.push('(at, conversation_id, seq) > (?, ?, ?)')
        values.push(q.after.at, q.after.conversationId, q.after.seq)
      }
    }
    const order = q.conversationId !== undefined ? 'seq' : 'at, conversation_id, seq'
    const rows = this.db.prepare(`SELECT data FROM record WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`).all(...values, q.limit)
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
