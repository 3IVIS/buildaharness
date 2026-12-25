import { describe, expect, it } from 'vitest'
import { routineProblems } from './checks.js'
import { ROUTINE_STARTERS, startRoutine } from './starters.js'

describe('starters', () => {
  it('start off with only what the person has to fill in left missing', () => {
    const missing = ROUTINE_STARTERS.map((s) => {
      const routine = startRoutine(s, s.id, 'UTC')
      expect(routine.on).toBe(false)
      return routineProblems(routine).map((p) => p.code)
    })
    expect(missing).toEqual([['missing_address'], ['missing_query'], []])
  })
})
