import { describe, expect, it } from 'vitest'
import { buildTurnFactsWith } from './turn-facts'

interface F { text: string; source: string; at?: string }
const ports = (on: boolean) => ({
  fromStated: (s: string, at: string, origin: string): F => ({ text: s, source: `llm:${origin}`, at }),
  modelInferredOn: (policy: boolean) => on && policy,
  now: () => 'T',
})

describe('buildTurnFactsWith', () => {
  it('turns the stated facts into facts with the turn origin', () => {
    const r = buildTurnFactsWith(ports(true), 's1', ['I live in Bonn'])
    expect(r).toEqual([{ text: 'I live in Bonn', source: 'llm:turn:s1', at: 'T' }])
  })
  it('drops the stated facts when the switch or the policy says so', () => {
    expect(buildTurnFactsWith(ports(false), 's', ['y'])).toEqual([])
    expect(buildTurnFactsWith(ports(true), 's', ['y'], false)).toEqual([])
  })
})
