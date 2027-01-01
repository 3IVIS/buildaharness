import type { Narrow } from './store.js'
import type { TimelineEntry } from './types.js'

export function at(entry: TimelineEntry): string {
  return entry.kind === 'message' ? entry.at : entry.startedAt
}

/** The words of an entry that can be searched. */
export function searchable(entry: TimelineEntry): string {
  return entry.kind === 'message' ? entry.text : [entry.summary, entry.tool, entry.result ?? ''].join(' ')
}

export function cosine(a: readonly number[], b: readonly number[]): number {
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
