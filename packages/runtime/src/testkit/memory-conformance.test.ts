import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expandMemoryConformance, type MemoryConformanceSpec } from './memory-conformance'

const core = JSON.parse(readFileSync(resolve(__dirname, '../../../../spec/memory-core.json'), 'utf8')) as { conformance: MemoryConformanceSpec }

describe('expandMemoryConformance (spec/memory-core.json conformance section)', () => {
  const c = expandMemoryConformance(core.conformance)
  it('expands every table to its recorded size', () => {
    expect(c.admit).toHaveLength(17)
    expect(c.route).toHaveLength(4 * 4 * 3 * 2 * 4)
    expect(c.render).toHaveLength(3 * 6)
    expect(c.audit).toHaveLength(6)
  })
  it('a fact is the defaults then the given fields; a judgement stays on the candidate only', () => {
    expect(c.mk('a', { key: 'k' })).toEqual({ extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 't', durable: true, source: 'user_asserted', text: 'a', key: 'k' })
    expect(c.admit[0].candidate).toMatchObject({ text: 'a', source: 'model_inferred', judgement: { containsSecret: true, looksLikeInstruction: false } })
    expect(c.render[0].facts[0]).not.toHaveProperty('judgement')
  })
  it('route cases omit an unset confidence', () => {
    expect(c.route[0]).toEqual({ mode: 'auto', writer: 'in_turn', source: 'user_asserted', durable: true })
    expect(c.route[1]).toEqual({ mode: 'auto', writer: 'in_turn', source: 'user_asserted', durable: true, confidence: 'high' })
  })
  it('audit helpers number the log and alternate the drafts', () => {
    expect(c.auditLog(3).map((e) => e.seq)).toEqual([1, 2, 3])
    expect(c.auditDrafts(3).map((d) => d.op)).toEqual(['add', 'retire', 'add'])
  })
})
