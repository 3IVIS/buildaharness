import { describe, expect, it } from 'vitest'
import { createArticleMeta } from './article-model.js'
import { citedSourceCount, markdownWithSources } from './article-cite.js'

const md = 'Cats sleep a lot. Dogs bark. Fish swim.\n'
const claim = (id: string, quote: string, sourceStatus = 'attached') => ({ id, sectionId: 's', quote, position: md.indexOf(quote), kind: 'factual', author: 'writer', authorAt: '', confirmed: false, sourceStatus })
const link = (c: string, s: string, origin = 'confirmed') => ({ id: `${c}${s}`, from: { type: 'claim', id: c }, to: { type: 'source', id: s }, kind: 'supported_by', origin, at: '' })
const src = (id: string, address: string) => ({ id, kind: 'web', address, trust: 'normal', freshness: 'current' })
const meta = {
  ...createArticleMeta('a', 'T'),
  claims: [claim('1', 'Cats sleep a lot.'), claim('2', 'Dogs bark.'), claim('3', 'Fish swim.')],
  sources: [src('x', 'https://cats.example/a'), src('y', 'https://dogs.example')],
  links: [link('1', 'x'), link('2', 'y'), link('2', 'x'), link('3', 'y', 'proposed')],
} as never

describe('exporting with sources', () => {
  it('numbers each backed claim and lists each source once, leaving unconfirmed links out', () => {
    expect(markdownWithSources(md, meta, false)).toBe('Cats sleep a lot.[1] Dogs bark.[1][2] Fish swim.\n\n## Sources\n\n1. <https://cats.example/a>\n2. <https://dogs.example>\n')
    expect(markdownWithSources(md, meta, true)).toContain('Dogs bark.[^1][^2] Fish swim.\n\n[^1]: <https://cats.example/a>\n[^2]: <https://dogs.example>\n')
    expect(citedSourceCount(md, meta)).toBe(2)
  })

  it('leaves a text with nothing to cite as it is', () => {
    expect(markdownWithSources(md, createArticleMeta('a', 'T'), false)).toBe(md)
  })
})
