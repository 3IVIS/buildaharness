import { describe, expect, it } from 'vitest'
import { actionsOfCase, failuresByAction } from './case-actions'

const c = (...runs: string[]) => JSON.stringify({ steps: runs.map((run) => ({ run })) })

describe('which action a case runs', () => {
  it('reads the actions from the steps, once each', () => {
    expect(actionsOfCase(c('check', 'move', 'check'))).toEqual(['check', 'move'])
  })
  it('gives none for text that is not a case', () => {
    expect(actionsOfCase('not json')).toEqual([])
    expect(actionsOfCase('{"steps": "x"}')).toEqual([])
    expect(actionsOfCase('{}')).toEqual([])
  })
  it('lists failing cases under the actions they run, and ignores passing ones', () => {
    const cases = [{ name: 'a', text: c('check') }, { name: 'b', text: c('check', 'move') }, { name: 'ok', text: c('check') }]
    expect(failuresByAction(cases, [{ name: 'a', ok: false }, { name: 'b', ok: false }, { name: 'ok', ok: true }])).toEqual({ check: ['a', 'b'], move: ['b'] })
  })
})
