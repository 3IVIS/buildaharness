import { describe, it, expect } from 'vitest'
import { settingRulesFromData, warnedChoice, type SettingRuleData } from './setting-rules'

interface C { enableWeb: boolean; key?: string; backend: string; email: boolean; provider?: string; host?: string; port?: number }

const ROWS: SettingRuleData[] = [
  { when: { enableWeb: true }, checks: [{ missing: ['key'], message: 'web needs key.' }] },
  { when: { backend: ['a', 'b'] }, checks: [{ missing: ['key'], message: 'backend "{backend}" needs key.' }] },
  { when: { email: true }, checks: [
    { if: { provider: 'smtp' }, missing: ['host', 'port'], message: 'smtp needs host and port.' },
    { missing: ['provider'], message: 'email needs a provider.' },
  ] },
]
const run = (c: Partial<C>): (string | undefined)[] => settingRulesFromData<C>(ROWS).map((rule) => rule({ enableWeb: false, backend: 'z', email: false, ...c }))

describe('settingRulesFromData (parts.setting_rules)', () => {
  it('gives nothing when no rule applies', () => {
    expect(run({})).toEqual([undefined, undefined, undefined])
  })
  it('applies a rule only when its when holds and a required setting is missing', () => {
    expect(run({ enableWeb: true })[0]).toBe('web needs key.')
    expect(run({ enableWeb: true, key: 'k' })[0]).toBeUndefined()
  })
  it('matches any of a list of values and puts a setting value in the message', () => {
    expect(run({ backend: 'b' })[1]).toBe('backend "b" needs key.')
    expect(run({ backend: 'c' })[1]).toBeUndefined()
  })
  it('runs checks in order, and a check with if applies only when that holds', () => {
    expect(run({ email: true, provider: 'smtp', host: 'h' })[2]).toBe('smtp needs host and port.')
    expect(run({ email: true, provider: 'smtp', host: 'h', port: 1 })[2]).toBeUndefined()
    expect(run({ email: true })[2]).toBe('email needs a provider.')
  })
})

describe('warnedChoice', () => {
  it('warns about a word outside the choices and uses the resolved word', () => {
    const warnings: string[] = []
    const read = warnedChoice(['x', 'y'], (raw) => (raw === 'x' ? 'x' : 'y'))
    expect(read('x', { name: 'V', warn: (m) => warnings.push(m) })).toBe('x')
    expect(warnings).toEqual([])
    expect(read('q', { name: 'V', warn: (m) => warnings.push(m) })).toBe('y')
    expect(warnings).toEqual(['V="q" is not one of x/y; using "y".'])
  })
})
