// Keeps a backend used as an index (governed mode) in step with our records.
import type { Backend } from './backend.js'
import type { Doc, RecordStore } from './store.js'
import type { Id, Memory } from './types.js'

/** Where a memory is in the index, and which text. A hash, not the text: an erase must leave no copy here. */
interface Entry {
  theirs: string
  hash: string
}

function hashed(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ text.charCodeAt(i), 0x811c9dc5)
  }
  return `${text.length}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`
}

const state = (id: string, data: unknown, a?: string): Doc => ({ collection: 'state', id, ...(a !== undefined && { a }), data })
const PENDING = 'index-pending'

export class Indexed {
  constructor(
    private readonly backend: Backend,
    private readonly store: RecordStore,
    private readonly onError?: (error: unknown) => void,
  ) {}

  /**
   * Brings these memories, and any that failed before, up to date. A failure never fails the write to our records: it is
   * reported and tried again with the next change or `reindex`. Returns the ids whose text may still be in the backend:
   * a delete that failed, or one after which the backend still holds it.
   */
  async sync(userId: string, ids: readonly Id[]): Promise<Id[]> {
    const waiting = (await this.store.docs(userId, 'state', { a: PENDING, limit: 1000 })).map((d) => d.data as Id)
    const kept: Id[] = []
    for (const id of new Set([...waiting, ...ids])) {
      try {
        if (!(await this.one(userId, id))) kept.push(id)
        await this.store.commit(userId, [], [{ collection: 'state', id: `ixp:${id}` }])
      } catch (error) {
        this.onError?.(error)
        kept.push(id)
        await this.store.commit(userId, [state(`ixp:${id}`, id, PENDING)])
      }
    }
    return kept
  }

  private async one(userId: string, id: Id): Promise<boolean> {
    const memory = (await this.store.doc(userId, 'memory', id))?.data as Memory | undefined
    const entry = (await this.store.doc(userId, 'state', `ix:${id}`))?.data as Entry | undefined
    // Approved text only: what waits, is disputed, was replaced or gives orders never reaches the backend.
    const text = memory?.status === 'active' && !memory.instructionLike ? memory.memory : undefined
    const hash = text === undefined ? undefined : hashed(text)
    if (entry?.hash === hash) return true
    let erased = true
    if (entry) {
      erased = (await this.backend.delete(entry.theirs)).erased
      await this.store.commit(userId, [], [{ collection: 'state', id: `ix:${id}` }, { collection: 'state', id: `ixr:${entry.theirs}` }])
    }
    if (text !== undefined) {
      const [added] = await this.backend.add(text, { userId }, { infer: false, metadata: { buildaharnessId: id } })
      if (!added) throw new Error(`${this.backend.name} stored nothing`)
      await this.store.commit(userId, [state(`ix:${id}`, { theirs: added.id, hash: hash! } satisfies Entry), state(`ixr:${added.id}`, id)])
    }
    return erased
  }

  /** Our ids of what the backend finds, best first. What it returns that we do not know is ignored. */
  async search(userId: string, query: string, limit: number): Promise<Id[]> {
    if (!query.trim()) return []
    try {
      const found = await this.backend.search(query, { userId }, limit)
      const ours = await Promise.all(found.map(async (item) => (await this.store.doc(userId, 'state', `ixr:${item.id}`))?.data as Id | undefined))
      return ours.filter((id): id is Id => id !== undefined)
    } catch (error) {
      this.onError?.(error)
      return []
    }
  }

  removeAll(userId: string): Promise<void> {
    return this.backend.deleteAll({ userId })
  }
}
