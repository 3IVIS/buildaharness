// For tests and trials: everything is gone when the process ends.
import type { Doc, Narrow, NewEntry, Position, Query, Ranked, RecordStore, RemoveScope } from './store.js'
import type { TimelineEntry } from './types.js'
import { at, bm25, cosine, fits, searchable } from './entry.js'
import { words as wordsOf } from './text.js'

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const byTime = (a: Position, b: Position): number => compare(a.at, b.at) || compare(a.conversationId, b.conversationId) || a.seq - b.seq

export class InMemoryStore implements RecordStore {
  private entries: TimelineEntry[] = []
  private readonly last = new Map<string, number>()
  private readonly derived = new Map<string, { userId: string; doc: Doc }>()
  private readonly docVectors = new Map<string, { model: string; vector: number[] }>()
  private readonly hidden = new Set<string>()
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

  async restore(entries: readonly TimelineEntry[], options: { replace?: boolean } = {}): Promise<number> {
    if (options.replace) for (const e of entries) await this.removeEntries(e.scope.userId, [e.id])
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
    return this.visible(q)
      .map((e) => ({ e, position: { at: at(e), conversationId: e.conversationId, seq: e.seq } }))
      .filter(({ position }) => q.after === undefined || order(position, q.after) > 0)
      .sort((a, b) => order(a.position, b.position))
      .slice(0, q.limit)
      .map(({ e }) => structuredClone(e))
  }

  private visible(narrow: Narrow): TimelineEntry[] {
    return this.entries.filter((e) => fits(e, narrow) && !this.hidden.has(JSON.stringify([e.scope.userId, e.id])))
  }

  async matchWords(narrow: Narrow, words: readonly string[], limit: number): Promise<Ranked[]> {
    const all = this.entries.filter((e) => e.scope.userId === narrow.userId)
    const scores = bm25(all.map((e) => wordsOf(searchable(e))), words)
    const fitting = new Set(this.visible(narrow))
    return all
      .map((entry, i) => ({ entry, score: scores[i]! }))
      .filter((r) => r.score > 0 && fitting.has(r.entry))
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
    return this.visible(narrow)
      .filter((e) => mine.has(e.id))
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
    // Derived records belong to the user, not to one conversation: they go when everything of the user goes.
    if (scope.agentId === undefined && scope.conversationId === undefined) {
      for (const [key, value] of this.derived) {
        if (value.userId !== scope.userId) continue
        this.derived.delete(key)
        this.docVectors.delete(key)
      }
    }
    if (scope.agentId === undefined) {
      for (const key of [...this.last.keys()]) {
        const [userId, conversationId] = JSON.parse(key) as [string, string]
        if (matches(userId, conversationId)) this.last.delete(key)
      }
    }
    return before - this.entries.length
  }

  private key(userId: string, collection: string, id: string): string {
    return JSON.stringify([userId, collection, id])
  }

  private collection(userId: string, collection: Doc['collection']): Doc[] {
    return [...this.derived.values()].filter((d) => d.userId === userId && d.doc.collection === collection).map((d) => d.doc)
  }

  async commit(userId: string, puts: readonly Doc[], removes: readonly Pick<Doc, 'collection' | 'id'>[] = []): Promise<void> {
    const copies = puts.map((doc) => structuredClone(doc))
    for (const { collection, id } of removes) {
      this.derived.delete(this.key(userId, collection, id))
      this.docVectors.delete(this.key(userId, collection, id))
    }
    for (const doc of copies) {
      const key = this.key(userId, doc.collection, doc.id)
      if (this.derived.get(key)?.doc.text !== doc.text) this.docVectors.delete(key)
      this.derived.set(key, { userId, doc })
    }
  }

  async doc(userId: string, collection: Doc['collection'], id: string): Promise<Doc | undefined> {
    return structuredClone(this.derived.get(this.key(userId, collection, id))?.doc)
  }

  async docs(userId: string, collection: Doc['collection'], o: { a?: string; b?: string; after?: string; limit: number }): Promise<Doc[]> {
    return structuredClone(
      this.collection(userId, collection)
        .filter((d) => (o.a === undefined || d.a === o.a) && (o.b === undefined || d.b === o.b) && (o.after === undefined || d.id > o.after))
        .sort((x, y) => (x.id < y.id ? -1 : 1))
        .slice(0, o.limit),
    )
  }

  async matchDocs(userId: string, collection: Doc['collection'], words: readonly string[], limit: number): Promise<{ doc: Doc; score: number }[]> {
    const all = this.collection(userId, collection)
    const scores = bm25(all.map((d) => wordsOf(d.text ?? '')), words)
    return structuredClone(all.map((doc, i) => ({ doc, score: scores[i]! })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit))
  }

  async putDocVector(userId: string, collection: Doc['collection'], id: string, model: string, vector: readonly number[]): Promise<void> {
    const key = this.key(userId, collection, id)
    if (this.derived.has(key)) this.docVectors.set(key, { model, vector: [...vector] })
  }

  async nearestDocs(userId: string, collection: Doc['collection'], model: string, vector: readonly number[], limit: number): Promise<{ doc: Doc; score: number }[]> {
    return structuredClone(
      this.collection(userId, collection)
        .flatMap((doc) => {
          const own = this.docVectors.get(this.key(userId, collection, doc.id))
          return own?.model === model ? [{ doc, score: cosine(vector, own.vector) }] : []
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, limit),
    )
  }

  async hide(userId: string, ids: readonly string[], hidden: boolean): Promise<void> {
    for (const id of ids) {
      if (hidden) this.hidden.add(JSON.stringify([userId, id]))
      else this.hidden.delete(JSON.stringify([userId, id]))
    }
  }

  async removeEntries(userId: string, ids: readonly string[]): Promise<void> {
    const gone = new Set(ids)
    this.entries = this.entries.filter((e) => e.scope.userId !== userId || !gone.has(e.id))
    this.vectors = this.vectors.filter((v) => this.has(v.userId, v.id))
  }

  async close(): Promise<void> {}
}
