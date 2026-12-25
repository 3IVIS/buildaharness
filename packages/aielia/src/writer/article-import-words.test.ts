import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { ArticleService } from './article-service.js'
import { createMemoryAdapterArticleStore } from './article-memory-store.js'

const make = () => new ArticleService({ store: createMemoryAdapterArticleStore(new InMemoryAdapter({ scope: 'thread', namespace: 'import-words' })), llm: {} as never })

describe('what a refused import says', () => {
  it('names the article that is already here, not its id', async () => {
    const s = make()
    const id = await s.create('Latency report', '# Latency report\n')
    const r = await s.importArticle(await s.exportArticle(id))
    expect(r).toEqual({ ok: false, reason: '“Latency report” is already here, so nothing was imported.' })
  })

  it('does not open a PDF as an article', async () => {
    const s = make()
    const r = await s.importTextFile('paper.pdf', '%PDF-1.7')
    expect(r.ok).toBe(false)
    expect(await s.list()).toEqual([])
  })
})
