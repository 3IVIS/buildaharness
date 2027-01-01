import type { Narrow } from './store.js'
import type { TimelineEntry } from './types.js'

export function at(entry: TimelineEntry): string {
  return entry.kind === 'message' ? entry.at : entry.startedAt
}

/** The words of an entry that can be searched. */
export function searchable(entry: TimelineEntry): string {
  return entry.kind === 'message' ? entry.text : [entry.summary, entry.tool, entry.result ?? ''].join(' ')
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0
  let dot = 0
  let x = 0
  let y = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!
    x += a[i]! * a[i]!
    y += b[i]! * b[i]!
  }
  return x && y ? dot / Math.sqrt(x * y) : 0
}

export function fits(e: TimelineEntry, q: Narrow): boolean {
  return (
    e.scope.userId === q.userId &&
    (q.agentId === undefined || e.scope.agentId === q.agentId) &&
    (q.conversationId === undefined || e.conversationId === q.conversationId) &&
    (q.notConversationId === undefined || e.conversationId !== q.notConversationId) &&
    (q.kind === undefined || e.kind === q.kind) &&
    (q.tool === undefined || (e.kind === 'action' && e.tool === q.tool)) &&
    (q.outcome === undefined || (e.kind === 'action' && e.outcome === q.outcome)) &&
    (q.since === undefined || at(e) >= q.since) &&
    (q.until === undefined || at(e) <= q.until)
  )
}

/** BM25 of each document against the query words; 0 where none occurs. */
export function bm25(documents: readonly (readonly string[])[], query: readonly string[]): number[] {
  const average = documents.reduce((sum, d) => sum + d.length, 0) / (documents.length || 1)
  const terms = [...new Set(query)].map((word) => ({ word, in: documents.filter((d) => d.includes(word)).length }))
  return documents.map((d) => {
    let score = 0
    for (const term of terms) {
      const times = d.filter((w) => w === term.word).length
      if (times === 0) continue
      const rarity = Math.log(1 + (documents.length - term.in + 0.5) / (term.in + 0.5))
      score += (rarity * times * 2.2) / (times + 1.2 * (0.25 + (0.75 * d.length) / average))
    }
    return score
  })
}
