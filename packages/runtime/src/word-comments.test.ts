import { describe, expect, it } from 'vitest'
import { readWordComments } from './word-comments'

const doc = '<w:body><w:p><w:r><w:t>Intro </w:t></w:r><w:commentRangeStart w:id="0"/><w:r><w:t>the p99 &amp; p50</w:t></w:r><w:r><w:delText>gone</w:delText></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p></w:body>'
const comments = '<w:comments><w:comment w:id="0" w:author="Ann" w:date="2026-01-01"><w:p w14:paraId="AA"><w:r><w:t>Which run?</w:t></w:r></w:p></w:comment><w:comment w:id="1" w:author="Bo"><w:p w14:paraId="BB"><w:r><w:t>Done already</w:t></w:r></w:p></w:comment></w:comments>'

describe('Word reviewer comments', () => {
  it('reads author, words and the text each is on, leaving resolved ones out', () => {
    expect(readWordComments(doc, comments, '<w15:commentsEx><w15:commentEx w15:paraId="BB" w15:done="1"/></w15:commentsEx>')).toEqual([{ author: 'Ann', text: 'Which run?', quote: 'the p99 & p50' }])
  })
})
