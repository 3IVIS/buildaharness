// Search over the record (blueprint section 6): several ways, each adding candidates of its own, merged by rank.
import { at } from './entry.js'
import type { Narrow, Ranked, RecordStore } from './store.js'
import { words } from './text.js'
import type { Embedder, Reranker, SearchHit, SearchOptions } from './types.js'

const DEFAULT_TOP_K = 10
const MAX_TOP_K = 100
/** Reciprocal rank fusion: the usual constant. */
const K = 60
/** The most a newer entry gains over an old one. */
const RECENCY = 0.1
const HALF_LIFE_DAYS = 90

export interface SearchPorts {
  store: RecordStore
  embedder?: Embedder
  reranker?: Reranker
  now?: () => Date
  onError?: (error: unknown) => void
}

export async function searchRecord(
  ports: SearchPorts,
  query: string,
  o: SearchOptions,
  notConversationId?: string,
  only: Pick<Narrow, 'kind' | 'tool' | 'outcome'> = {},
): Promise<SearchHit[]> {
  const { store, embedder, reranker } = ports
  const topK = Math.min(Math.max(1, Math.floor(o.topK ?? DEFAULT_TOP_K)), MAX_TOP_K)
  const pool = Math.max(topK * 4, 40)
  const narrow: Narrow = {
    userId: o.filters.userId,
    agentId: o.filters.agentId,
    conversationId: o.filters.runId,
    notConversationId,
    since: o.since,
    until: o.until,
    ...only,
  }

  const meaning = async (): Promise<Ranked[]> => {
    if (!embedder || !query.trim()) return []
    try {
      const [vector] = await embedder.embed([query])
      const found = await store.nearest(narrow, embedder.model, vector!, pool)
      return found.filter((r) => r.score >= (o.threshold ?? embedder.minSimilarity ?? 0))
    } catch (error) {
      ports.onError?.(error)
      return []
    }
  }
  const [byWords, byMeaning] = await Promise.all([store.matchWords(narrow, words(query), pool), meaning()])

  const merged = new Map<string, SearchHit>()
  const add = (way: 'keyword' | 'meaning', ranked: Ranked[]): void => {
    ranked.forEach(({ entry }, rank) => {
      const hit = merged.get(entry.id) ?? { ...entry, score: 0, ways: [] }
      hit.score += 1 / (K + rank + 1)
      hit.ways.push(way)
      merged.set(entry.id, hit)
    })
  }
  add('keyword', byWords)
  add('meaning', byMeaning)

  const now = (ports.now?.() ?? new Date()).getTime()
  for (const hit of merged.values()) {
    const days = Math.max(0, now - Date.parse(at(hit))) / 86_400_000
    hit.score *= 1 + RECENCY * 0.5 ** (days / HALF_LIFE_DAYS)
  }
  let hits = [...merged.values()].sort((a, b) => b.score - a.score)
  if (reranker && hits.length > 1) {
    try {
      const head = hits.slice(0, pool)
      const scores = await reranker.score(query, head.map((h) => (h.kind === 'message' ? h.text : h.summary)))
      hits = head.map((h, i) => ({ ...h, score: scores[i] ?? 0 })).sort((a, b) => b.score - a.score)
    } catch (error) {
      ports.onError?.(error)
    }
  }
  return hits.slice(0, topK)
}
