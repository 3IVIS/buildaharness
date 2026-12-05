import { describe, it, expect } from 'vitest'

import { prepareSettingsSave } from './settings-view'
describe('prepareSettingsSave', () => {
  const config = { a: 1, b: 'x', web: false }
  it('sends only the changed keys when valid', () => {
    expect(prepareSettingsSave({ ...config, a: 2 }, config, ['a', 'b', 'web'], ['web'], () => null, 'bad')).toEqual({ ok: true, patch: { a: 2 } })
  })
  it('tells the validator whether a watched field changed', () => {
    const seen: boolean[] = []
    prepareSettingsSave({ ...config, a: 2 }, config, ['a', 'web'], ['web'], (_p, t) => (seen.push(t), null), 'bad')
    prepareSettingsSave({ ...config, web: true }, config, ['a', 'web'], ['web'], (_p, t) => (seen.push(t), null), 'bad')
    expect(seen).toEqual([false, true])
  })
  it('returns the validator message, or the fallback when it throws', () => {
    expect(prepareSettingsSave({ ...config, a: 2 }, config, ['a'], [], () => 'no', 'bad')).toEqual({ ok: false, error: 'no' })
    expect(prepareSettingsSave({ ...config, a: 2 }, config, ['a'], [], () => { throw new Error('x') }, 'bad')).toEqual({ ok: false, error: 'bad' })
  })
})
