// For tests and trials: everything is gone when the process ends.
import type { NewEntry, Position, Query, RecordStore, RemoveScope } from './store.js'
import type { TimelineEntry } from './types.js'

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const byTime = (a: Position, b: Position): number => compare(a.at, b.at) || compare(a.conversationId, b.conversationId) || a.seq - b.seq

export class InMemoryStore implements RecordStore {
  private entries: TimelineEntry[] = []
  private readonly last = new Map<string, number>()

  private has(userId: string, id: string): boolean {
    return this.entries.some((e) => e.scope.userId === userId && e.id === id)
  }

  async append(entries: readonly NewEntry[]): Promise<TimelineEntry[]> {
    const stored: TimelineEntry[] = []
    for (const entry of entries) {
      if (this.has(entry.scope.userId, entry.id)) continue
      const key = JSON.stringify([entry.scope.userId, entry.conversationId])
      const seq = (this.last.get(key) ?? 0) + 1
      this.last.set(key, seq)
      const full = structuredClone({ ...entry, seq }) as TimelineEntry
      this.entries.push(full)
      stored.push(structuredClone(full))
    }
    return stored
  }

  async restore(entries: readonly TimelineEntry[]): Promise<number> {
    let added = 0
    for (const entry of entries) {
      const { userId } = entry.scope
      const taken = this.entries.some((e) => e.scope.userId === userId && e.conversationId === entry.conversationId && e.seq === entry.seq)
      if (taken || this.has(userId, entry.id)) continue
      const key = JSON.stringify([userId, entry.conversationId])
      this.last.set(key, Math.max(this.last.get(key) ?? 0, entry.seq))
      this.entries.push(structuredClone(entry))
      added++
    }
    return added
  }

  async get(userId: string, id: string): Promise<TimelineEntry | undefined> {
    return structuredClone(this.entries.find((e) => e.scope.userId === userId && e.id === id))
  }

  async query(q: Query): Promise<TimelineEntry[]> {
    const order = q.conversationId === undefined ? byTime : (a: Position, b: Position) => a.seq - b.seq
    return this.entries
      .filter(
        (e) =>
          e.scope.userId === q.userId &&
          (q.agentId === undefined || e.scope.agentId === q.agentId) &&
          (q.conversationId === undefined || e.conversationId === q.conversationId) &&
          (q.kind === undefined || e.kind === q.kind) &&
          (q.tool === undefined || (e.kind === 'action' && e.tool === q.tool)) &&
          (q.outcome === undefined || (e.kind === 'action' && e.outcome === q.outcome)) &&
          (q.since === undefined || at(e) >= q.since) &&
          (q.until === undefined || at(e) <= q.until),
      )
      .map((e) => ({ e, position: { at: at(e), conversationId: e.conversationId, seq: e.seq } }))
      .filter(({ position }) => q.after === undefined || order(position, q.after) > 0)
      .sort((a, b) => order(a.position, b.position))
      .slice(0, q.limit)
      .map(({ e }) => structuredClone(e))
  }

  async remove(scope: RemoveScope): Promise<number> {
    const matches = (userId: string, conversationId: string, agentId?: string): boolean =>
      userId === scope.userId &&
      (scope.conversationId === undefined || conversationId === scope.conversationId) &&
      (scope.agentId === undefined || agentId === scope.agentId)
    const before = this.entries.length
    this.entries = this.entries.filter((e) => !matches(e.scope.userId, e.conversationId, e.scope.agentId))
    if (scope.agentId === undefined) {
      for (const key of [...this.last.keys()]) {
        const [userId, conversationId] = JSON.parse(key) as [string, string]
        if (matches(userId, conversationId)) this.last.delete(key)
      }
    }
    return before - this.entries.length
  }

  async close(): Promise<void> {}
}

export function at(entry: TimelineEntry): string {
  return entry.kind === 'message' ? entry.at : entry.startedAt
}
