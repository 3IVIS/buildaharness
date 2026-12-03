import { describe, expect, it } from 'vitest'
import type { ILLMClient } from '@buildaharness/runtime'
import { ArticleService, createArticleChatPort, createMemoryArticleStore, type ArticleStore } from './article-service.js'

const MD = '# Post\n\n## Latency\n\nThe p99 was 18 ms.\n'
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** A store that yields on every read, as a real one (IndexedDB, files) does. */
function slow(store: ArticleStore): ArticleStore {
  return new Proxy(store, { get: (t, k) => (k === 'load' ? async (id: string) => { const v = await t.load(id); await tick(); return v } : (t as never)[k]) })
}

/** The save-through-queue race (fixed 2026-12-03): with no queued service, two chat saves on one article each read, merged, then wrote, so the later write undid the earlier one. */
describe('createArticleChatPort without a queued service', () => {
  it('keeps both of two chat captures that save at once on the same article', async () => {
    const mem = createMemoryArticleStore()
    const service = new ArticleService({ store: mem, llm: {} as unknown as ILLMClient, newId: () => 'art1' })
    const id = await service.create('Post', MD)
    const port = createArticleChatPort(slow(mem))
    const base = await port.load()
    const withNote = async (text: string) => {
      const s = await port.load()
      s.comments.push({ id: `wc-${text}@${id}`, articleId: id, text, state: 'open', conflictsWith: [], origin: 'chat', capturedAt: 'T' } as never)
      return s
    }
    const [a, b] = await Promise.all([withNote('first'), withNote('second')])
    await Promise.all([port.save(a, base), port.save(b, base)])
    const { meta } = await service.get(id)
    expect(meta.comments.map((c) => c.text).sort()).toEqual(['first', 'second'])
  })
})
