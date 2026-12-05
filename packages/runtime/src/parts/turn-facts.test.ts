import { describe, expect, it } from 'vitest'
import { buildTurnFactsWith } from './turn-facts'

interface F { text: string; source: string; at?: string }
const ports = (on: boolean) => ({
  lexical: (m: string, origin: string): F[] => [{ text: m, source: `lex:${origin}` }],
  fromStated: (s: string, at: string, origin: string): F => ({ text: s, source: `llm:${origin}`, at }),
  modelInferredOn: (policy: boolean) => on && policy,
  now: () => 'T',
})

describe('buildTurnFactsWith', () => {
  it('merges the lexical and the stated facts with the turn origin', () => {
    const r = buildTurnFactsWith(ports(true), 's1', 'I like tea', ['I live in Bonn'])
    expect(r.map((f) => f.text).sort()).toEqual(['I like tea', 'I live in Bonn'])
    expect(r.find((f) => f.text === 'I live in Bonn')).toMatchObject({ source: 'llm:turn:s1', at: 'T' })
  })
  it('drops the stated facts when the switch or the policy says so', () => {
    expect(buildTurnFactsWith(ports(false), 's', 'x', ['y']).map((f) => f.text)).toEqual(['x'])
    expect(buildTurnFactsWith(ports(true), 's', 'x', ['y'], false).map((f) => f.text)).toEqual(['x'])
  })
})
