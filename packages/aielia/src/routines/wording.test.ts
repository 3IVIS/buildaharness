import { describe, expect, it } from 'vitest'
import { describeRoutineChange } from './changes.js'
import { createRoutine } from './model.js'
import type { Routine } from './model.js'
import { applyRoutineOperations } from './operations.js'
import { routineStepCards } from './step-cards.js'

const routine = (): Routine => ({ ...createRoutine({ id: 'r', name: 'Watch' }), steps: [{ id: 's1', order: 0, title: '', type: 'ask_model', task: 'summarise', instructions: 'Summarise what is new.', inputs: [] }] })
const why = (op: unknown): string => {
  const done = applyRoutineOperations(routine(), [op])
  return done.ok ? '' : done.reasons[0]!.reason
}

describe('what a person reads', () => {
  it('says what a preview would write', () => {
    expect(describeRoutineChange(routine(), [{ op: 'update_routine', name: 'Desk watch', description: 'The desk.' }], true))
      .toBe('Would change the name to “Desk watch”. Would change the description to “The desk.”.')
    expect(describeRoutineChange(routine(), [{ op: 'update_step', id: 's1', set: { instructions: 'Say less.', onlyIf: null } }], true))
      .toBe('Would change the step "Ask the model": instructions “Say less.”, which steps it uses.')
    expect(describeRoutineChange(routine(), [{ op: 'set_limits', perRunUsd: 0.5 }], true)).toBe('Would change the limits: spend cap per run “0.5”.')
    // once made, it is said briefly
    expect(describeRoutineChange(routine(), [{ op: 'update_routine', name: 'Desk watch' }])).toBe('Changed the name.')
  })

  it('has no inner names in a refusal or on a step card', () => {
    expect(why({ op: 'add_step', id: 's2', step: { type: 'web_search', query: 'x', maxResults: 99 } })).toBe('the number of results can be at most 20')
    expect(why({ op: 'set_limits', runMinutes: 0 })).toBe('the longest run must be more than 0')
    expect(why({ op: 'set_schedule', schedule: { rule: { kind: 'daily', time: '07:00', zone: 'Mars/Base' }, missed: 'skip' } })).toBe('the schedule cannot be used: there is no time zone with that name')
    expect(routineStepCards(routine())[0]!.detail).toBe('Summarise what is new.')
  })

})
