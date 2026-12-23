import { describe, expect, it } from 'vitest'
import { createRoutine, readRoutine, unattendedRecipients } from './model.js'
import type { Routine } from './model.js'
import { applyRoutineOperations, routineFromItems, routineItems } from './operations.js'
import { routineProblems } from './checks.js'

const apply = (routine: Routine, ops: unknown[]): Routine => {
  const result = applyRoutineOperations(routine, ops)
  if (!result.ok) throw new Error(JSON.stringify(result.reasons))
  return result.routine
}
const add = (id: string, step: Record<string, unknown>) => ({ op: 'add_step', id, step })

const priceWatch = () => apply(createRoutine({ id: 'r', name: 'Price watch' }), [
  { op: 'set_schedule', schedule: { rule: { kind: 'weekly', weekday: 1, time: '07:00', zone: 'Europe/London' }, missed: 'run_once' } },
  add('page', { type: 'fetch_page', url: 'https://example.com/price' }),
  add('changed', { type: 'changed_since_last', input: 'page' }),
  add('draft', { type: 'write_email', instructions: 'Say what changed', inputs: ['page'], onlyIf: 'changed' }),
  add('send', { type: 'send_email', draft: 'draft', to: ['sam@example.com'], onlyIf: 'changed' }),
])
const codes = (r: Routine) => routineProblems(r).map((p) => p.code)

describe('routine operations', () => {
  it('builds a routine that passes the checks, stays off and round-trips', () => {
    const routine = priceWatch()
    expect(routine.on).toBe(false)
    expect(routine.revision).toBe(1)
    expect(routine.steps.map((s) => [s.id, s.order])).toEqual([['page', 0], ['changed', 1], ['draft', 2], ['send', 3]])
    expect(codes(routine)).toEqual([])
    expect(readRoutine(JSON.parse(JSON.stringify(routine)))).toMatchObject({ ok: true, value: routine })
    expect(routineFromItems(routineItems(routine), 1)).toEqual(routine)
  })

  it('refuses a damaged record', () => {
    expect(readRoutine({ ...priceWatch(), steps: [{ id: 'x', type: 'run_shell' }] }).ok).toBe(false)
  })

  it('applies all or none and refuses a stale batch', () => {
    const routine = priceWatch()
    const bad = applyRoutineOperations(routine, [{ op: 'remove_step', id: 'send' }, { op: 'remove_step', id: 'nope' }])
    expect(bad).toMatchObject({ ok: false, reasons: [{ index: 1 }] })
    expect(routine.steps).toHaveLength(4)
    expect(applyRoutineOperations(routine, [], { baseRevision: 0 })).toMatchObject({ ok: false, stale: true })
  })

  it('cannot turn a routine on, allow a send or change a step type', () => {
    const routine = priceWatch()
    for (const op of [
      { op: 'update_routine', on: true },
      { op: 'update_routine', allowance: { recipients: ['x@y.com'], revision: 2 } },
      { op: 'update_step', id: 'page', set: { type: 'notify' } },
      { op: 'add_step', id: 'evil', step: { type: 'fetch_page', command: 'rm' } },
      { op: 'set_schedule', schedule: { rule: { kind: 'daily', time: '07:00', zone: 'Mars/Base' }, missed: 'skip' } },
    ]) expect(applyRoutineOperations(routine, [op]).ok).toBe(false)
  })

  it('withdraws the allowance when steps change and keeps it otherwise', () => {
    const routine: Routine = { ...priceWatch(), allowance: { recipients: ['sam@example.com'], revision: 1 } }
    expect(unattendedRecipients(apply(routine, [{ op: 'update_routine', name: 'Prices' }]))).toEqual(['sam@example.com'])
    for (const op of [
      { op: 'update_step', id: 'send', set: { to: ['eve@example.com'] } },
      { op: 'move_step', id: 'page', index: 3 },
      { op: 'remove_step', id: 'draft' },
    ]) expect(apply(routine, [op]).allowance).toBeUndefined()
    expect(unattendedRecipients({ ...routine, revision: 2 })).toEqual([])
  })
})

describe('checks before turning on', () => {
  const broken = (op: unknown) => codes(apply(priceWatch(), [op]))

  it('names each thing that is missing or wrong', () => {
    expect(codes(createRoutine({ id: 'e', name: 'Empty' }))).toEqual(['no_steps'])
    expect(broken({ op: 'update_step', id: 'page', set: { url: '' } })).toEqual(['missing_address'])
    expect(broken({ op: 'update_step', id: 'page', set: { url: 'file:///etc/passwd' } })).toEqual(['bad_address'])
    expect(broken({ op: 'update_step', id: 'send', set: { to: [] } })).toEqual(['missing_recipient'])
    expect(broken({ op: 'update_step', id: 'send', set: { to: ['sam'] } })).toEqual(['bad_recipient'])
    expect(broken({ op: 'update_step', id: 'changed', set: { onlyIf: 'send' } })).toEqual(['bad_only_if'])
    expect(broken({ op: 'update_step', id: 'send', set: { draft: 'page' } })).toEqual(['send_without_draft'])
    expect(broken({ op: 'set_limits', perRunUsd: null })).toEqual(['no_spend_cap'])
    const zone: Routine = { ...priceWatch(), schedule: { rule: { kind: 'daily', time: '07:00', zone: 'Mars/Base' }, missed: 'skip' } }
    expect(codes(zone)).toEqual(['bad_schedule'])
  })

  it('needs no spend cap without model steps', () => {
    const routine = apply(createRoutine({ id: 'n', name: 'Ping' }), [add('n', { type: 'notify', message: 'water the plants' }), { op: 'set_limits', perRunUsd: null, perDayUsd: null }])
    expect(codes(routine)).toEqual([])
  })
})
