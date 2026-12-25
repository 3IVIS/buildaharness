import { describe, it, expect } from 'vitest'
import { ArticleService, createMemoryArticleStore, CHANGED_WHILE_TYPING, serializeByArticle } from './article-service'

const TEXT = '# Post\n\nThe first line.\n\nThe second line.\n'
const make = async () => {
  const service = serializeByArticle(new ArticleService({ store: createMemoryArticleStore(), llm: {} as never }))
  const id = await service.create('Post', TEXT)
  return { service, id }
}

describe('saving typed text over a text that changed meanwhile', () => {
  it('keeps both changes', async () => {
    const { service, id } = await make()
    await service.updateText(id, TEXT.replace('first', 'resolved'), { analyze: false })
    const out = await service.updateText(id, TEXT.replace('second line.', 'second line. Typed.'), { analyze: false, base: TEXT })
    expect(out.bundle.markdown).toBe(TEXT.replace('first', 'resolved').replace('second line.', 'second line. Typed.'))
    expect(out.conflict).toBeUndefined()
  })
  it('keeps the typed words where both changed them, and the other text as a version', async () => {
    const { service, id } = await make()
    const theirs = TEXT.replace('first', 'resolved')
    await service.updateText(id, theirs, { analyze: false })
    const out = await service.updateText(id, TEXT.replace('first', 'typed'), { analyze: false, base: TEXT })
    expect(out.conflict).toBe(true)
    expect(out.bundle.markdown).toContain('typed')
    expect(out.bundle.snapshots.find((x) => x.label === CHANGED_WHILE_TYPING)?.markdown).toBe(theirs)
  })
})
