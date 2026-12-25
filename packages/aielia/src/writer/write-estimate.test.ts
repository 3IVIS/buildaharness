import { describe, expect, it } from 'vitest'
import { createArticleMeta } from './article-model.js'
import { estimateResolve } from './write-estimate.js'

const claim = (id: string) => ({ id, sectionId: 's', quote: id, position: 0, kind: 'factual', author: 'writer', authorAt: '', confirmed: false, sourceStatus: 'attached' })
const meta = { ...createArticleMeta('a', 'T'), claims: [claim('1'), claim('2')], sources: [{ id: 'x', kind: 'web', passage: 'p'.repeat(4000), trust: 'normal', freshness: 'current' }], links: ['1', '2'].map((c) => ({ id: `l${c}`, from: { type: 'claim', id: c }, to: { type: 'source', id: 'x' }, kind: 'supported_by', origin: 'confirmed', at: '' })) } as never

describe('the estimate before Check all and Resolve all', () => {
  it('uses the price table without history and the writer’s own average with it', () => {
    const pricing = { backend: 'anthropic', model: 'claude-sonnet-4-6' }
    expect(estimateResolve('checkable', meta, 1000, { byType: [], records: [] }, pricing)).toMatch(/^about (under )?\$[\d.]+, 10 s$/)
    expect(estimateResolve('checkable', meta, 1000, { byType: [{ id: 'support', usd: 3, calls: 3 }], records: [] }, pricing)).toBe('about $2.00, 10 s')
  })

  it('gives no dollar figure it does not know, and nothing when no call is made', () => {
    expect(estimateResolve('all', meta, 1000, { byType: [], records: [] }, { backend: 'claude-cli' })).toBe('about 10 s')
    expect(estimateResolve('links', meta, 1000, { byType: [], records: [] }, { backend: 'anthropic' })).toBeUndefined()
  })
})
