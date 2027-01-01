// For tests and trials: everything is gone when the process ends.
import type { Narrow, NewEntry, Position, Query, Ranked, RecordStore, RemoveScope } from './store.js'
import type { TimelineEntry } from './types.js'
import { at, cosine, fits, searchable } from './entry.js'
import { words as wordsOf } from './text.js'

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const byTime = (a: Position, b: Position): number => compare(a.at, b.at) || compare(a.conversationId, b.conversationId) || a.seq - b.seq

export class InMemoryStore implements RecordStore {
  private entries: TimelineEntry[] = []
  private readonly last = new Map<string, number>()
  private vectors: { userId: string; id: string; model: string; vector: readonly number[] }[] = []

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
      .filter((e) => fits(e, q))
      .map((e) => ({ e, position: { at: at(e), conversationId: e.conversationId, seq: e.seq } }))
      .filter(({ position }) => q.after === undefined || order(position, q.after) > 0)
      .sort((a, b) => order(a.position, b.position))
      .slice(0, q.limit)
      .map(({ e }) => structuredClone(e))
  }

  async matchWords(narrow: Narrow, words: readonly string[], limit: number): Promise<Ranked[]> {
    const docs = this.entries.filter((e) => e.scope.userId === narrow.userId).map((entry) => ({ entry, words: wordsOf(searchable(entry)) }))
    const average = docs.reduce((sum, d) => sum + d.words.length, 0) / (docs.length || 1)
    const found = [...new Set(words)].map((word) => ({ word, in: docs.filter((d) => d.words.includes(word)).length }))
    return docs
      .filter((d) => fits(d.entry, narrow))
      .map((d) => {
        let score = 0
        for (const term of found) {
          const times = d.words.filter((w) => w === term.word).length
          if (times === 0) continue
          const rarity = Math.log(1 + (docs.length - term.in + 0.5) / (term.in + 0.5))
          score += (rarity * times * 2.2) / (times + 1.2 * (0.25 + (0.75 * d.words.length) / average))
        }
        return { entry: d.entry, score }
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((r) => structuredClone(r))
  }

  async putVectors(userId: string, model: string, vectors: readonly { id: string; vector: readonly number[] }[]): Promise<void> {
    for (const { id, vector } of vectors) {
      if (!this.has(userId, id)) continue
      this.vectors = this.vectors.filter((v) => !(v.userId === userId && v.id === id && v.model === model))
      this.vectors.push({ userId, id, model, vector: [...vector] })
    }
  }

  async nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]> {
    const mine = new Map(this.vectors.filter((v) => v.userId === narrow.userId && v.model === model).map((v) => [v.id, v.vector]))
    return this.entries
      .filter((e) => fits(e, narrow) && mine.has(e.id))
      .map((entry) => ({ entry, score: cosine(vector, mine.get(entry.id)!) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((r) => structuredClone(r))
  }

  async withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]> {
    const have = new Set(this.vectors.filter((v) => v.userId === userId && v.model === model).map((v) => v.id))
    return structuredClone(this.entries.filter((e) => e.scope.userId === userId && !have.has(e.id)).slice(0, limit))
  }

  async remove(scope: RemoveScope): Promise<number> {
    const matches = (userId: string, conversationId: string, agentId?: string): boolean =>
      userId === scope.userId &&
      (scope.conversationId === undefined || conversationId === scope.conversationId) &&
      (scope.agentId === undefined || agentId === scope.agentId)
    const before = this.entries.length
    this.entries = this.entries.filter((e) => !matches(e.scope.userId, e.conversationId, e.scope.agentId))
    this.vectors = this.vectors.filter((v) => this.has(v.userId, v.id))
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
