import { describe, expect, it } from 'vitest'
import { createArticleMeta } from './article-model.js'
import { openWork } from './article-open-work.js'

const claim = (id: string, sourceStatus: string, kind = 'factual') => ({ id, sectionId: 's', quote: id, position: 0, kind, author: 'writer', authorAt: '', confirmed: false, sourceStatus })

describe('open work before handing an article over', () => {
  it('is empty when nothing is open', () => {
    expect(openWork(createArticleMeta('a', 'T'))).toEqual([])
  })

  it('names unsourced and unchecked claims and open comments, and leaves opinions out', () => {
    const meta = { ...createArticleMeta('a', 'T'), claims: [claim('1', 'none'), claim('2', 'none'), claim('3', 'attached'), claim('4', 'none', 'opinion')], comments: [{ state: 'open' }] }
    expect(openWork(meta as never)).toEqual(['2 claims without a source', '1 not checked', '1 comment open'])
  })
})
