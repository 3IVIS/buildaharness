import { describe, expect, it } from 'vitest'
import { createArticleMeta } from './article-model.js'
import { addReviewerComments } from './article-comments.js'

describe('reviewer comments from a Word file', () => {
  const md = 'The **p99** latency\nwas 18 ms.\n'

  it('ties each to its words past the Markdown marks, and keeps one whose words are not found', () => {
    const meta = addReviewerComments(createArticleMeta('a', 'T'), md, [{ author: 'Ann', text: 'Which run?', quote: 'p99 latency was' }, { text: 'Check this', quote: 'not in the text' }], 'T')
    expect(meta.comments.map((c) => [c.label, c.reviewer, c.span && md.slice(c.span.start, c.span.end)])).toEqual([['W1', 'Ann', 'p99** latency\nwas'], ['W2', undefined, undefined]])
    expect(meta.comments[1].text).toBe('Check this (on “not in the text”)')
  })
})
