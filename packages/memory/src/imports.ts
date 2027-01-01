// Memories brought from another framework (blueprint section 10): usable at once, tagged, and shown as unconfirmed.
import type { Mem0 } from './mem0.js'
import { mem0Id, MEM0_MOST } from './mem0.js'
import type { Iso } from './types.js'

export interface ForeignMemory {
  /** Their id, kept: importing again adds nothing twice. */
  id: string
  memory: string
  createdAt?: Iso
  updatedAt?: Iso
  metadata?: Record<string, unknown>
}

export interface ImportReport {
  /** What came in (or, on a dry run, would): all of it unconfirmed until the person says otherwise. */
  added: { id: string; memory: string }[]
  /** Already here. */
  skipped: number
  /** Screened out, or something the person asked to have forgotten. */
  blocked: number
  /** The source may hold more than it gave. */
  truncated: boolean
}

/** Everything mem0's open-source library holds for one user. */
export async function fromMem0(mem0: Pick<Mem0, 'getAll'>, userId: string): Promise<{ memories: ForeignMemory[]; truncated: boolean }> {
  const { results } = await mem0.getAll({ filters: { user_id: mem0Id(userId) }, topK: MEM0_MOST })
  return { memories: results, truncated: results.length >= MEM0_MOST }
}

/** The hosted mem0 client, which has pages. Written to its published types; not run against the service. */
export async function fromMem0Platform(
  client: { getAll(o: Record<string, unknown>): Promise<{ results: { id: string; memory?: string; createdAt?: unknown; updatedAt?: unknown; metadata?: unknown }[] }> },
  userId: string,
  pageSize = 100,
): Promise<{ memories: ForeignMemory[]; truncated: boolean }> {
  const memories: ForeignMemory[] = []
  const seen = new Set<string>()
  const day = (v: unknown): string | undefined => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : undefined)
  for (let page = 1; ; page++) {
    const { results } = await client.getAll({ filters: { user_id: userId }, page, pageSize })
    let fresh = 0
    for (const m of results) {
      if (seen.has(m.id) || !m.memory) continue
      seen.add(m.id)
      fresh++
      const createdAt = day(m.createdAt)
      const updatedAt = day(m.updatedAt)
      memories.push({
        id: m.id,
        memory: m.memory,
        ...(createdAt !== undefined && { createdAt }),
        ...(updatedAt !== undefined && { updatedAt }),
        ...(typeof m.metadata === 'object' && m.metadata !== null && { metadata: m.metadata as Record<string, unknown> }),
      })
    }
    // A short page is the last; a page with nothing new means the paging is not what was expected.
    if (results.length < pageSize || fresh === 0) return { memories, truncated: fresh === 0 && results.length > 0 }
  }
}
