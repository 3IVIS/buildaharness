import { describe, expect, it } from 'vitest'
import { createRoutine } from './model.js'
import type { Routine } from './model.js'
import { applyRoutineOperations } from './operations.js'
import { routineStepCards, stepChanges, stepOutputText, stepsUsing } from './step-cards.js'

function watch(): Routine {
  const made = applyRoutineOperations(createRoutine({ id: 'r', name: 'Price watch' }), [
    { op: 'add_step', id: 'page', step: { type: 'fetch_page', url: 'https://example.com/price' } },
    { op: 'add_step', id: 'changed', step: { type: 'changed_since_last', input: 'page' } },
    { op: 'add_step', id: 'draft', step: { type: 'write_email', instructions: 'Say the new price', onlyIf: 'changed' } },
    { op: 'add_step', id: 'send', step: { type: 'send_email', draft: 'draft', to: ['sam@example.com'] } },
  ])
  if (!made.ok) throw new Error(JSON.stringify(made.reasons))
  return made.routine
}

describe('routineStepCards', () => {
  it('says what asks first, what leaves the device and which earlier steps can be named', () => {
    const cards = routineStepCards(watch())
    expect(cards.map((c) => [c.number, c.asksFirst, !!c.leaves])).toEqual([[1, false, true], [2, false, false], [3, false, true], [4, true, true]])
    expect(cards[2]!.condition).toBe('only if step 2 says yes')
    expect(cards[2]!.choices.yesNo.map((c) => c.id)).toEqual(['changed'])
    expect(cards[3]!.choices.draft.map((c) => c.id)).toEqual(['draft'])
    expect(cards[0]!.choices.output).toEqual([])
  })

  it('names the steps that use one, and words a stored output', () => {
    expect(stepsUsing(watch(), 'changed')).toEqual([3])
    expect(stepsUsing(watch(), 'send')).toEqual([])
    expect(stepOutputText('{"yes":false,"first":true,"text":"x"}')).toBe('no')
    expect(stepOutputText('{"yes":true,"assumed":true,"first":true,"text":"cut off')).toBe('yes (assumed, because this is a test)')
    expect(stepOutputText('{"url":"u","text":"10 EUR"}')).toBe('10 EUR')
    expect(stepOutputText('no')).toBe('no')
  })

  it('does not say a send asks first once its recipients are allowed for this revision', () => {
    const routine = watch()
    const allowed = { ...routine, allowance: { recipients: ['sam@example.com'], revision: routine.revision } }
    expect(routineStepCards(allowed)[3]!.asksFirst).toBe(false)
  })
})

describe('stored changes', () => {
  it('are read from a clipped record too', () => {
    const clipped = `${JSON.stringify({ yes: true, first: false, diff: '- 49 EUR "old"\n+ 42 EUR\n…', before: 'x'.repeat(50) }).slice(0, 90)}…`
    expect(stepChanges(clipped)).toEqual([{ type: 'del', text: '49 EUR "old"' }, { type: 'add', text: '42 EUR' }])
    expect(stepChanges('{"yes":false,"first":false,"text":"a"}')).toBeUndefined()
  })
})
