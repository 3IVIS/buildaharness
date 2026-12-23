import { describe, expect, it } from 'vitest'
import { createWorkplan, readWorkplan } from './model.js'
import { applyWorkplanOperations } from './operations.js'

function sample() {
  const result = applyWorkplanOperations(createWorkplan('p1', 'Office move'), [
    { op: 'add_task', id: 't1', title: 'Find' },
    { op: 'add_task', id: 't2', title: 'Visit', parentId: 't1' },
    { op: 'add_task', id: 't3', title: 'Fit out' },
    { op: 'add_link', from: 't2', to: 't3' },
  ], { by: 'person' })
  if (!result.ok) throw new Error(JSON.stringify(result.reasons))
  return result.plan
}

describe('reading a stored plan', () => {
  it('reads back what was written', () => {
    const plan = sample()
    const read = readWorkplan(JSON.parse(JSON.stringify(plan)))
    expect(read.ok && read.value).toEqual(plan)
  })

  const damaged: [string, (p: any) => void, RegExp][] = [
    ['a missing parent', (p) => (p.tasks[1].parentId = 'nope'), /missing parent/],
    ['a repeated task id', (p) => p.tasks.push({ ...p.tasks[2] }), /duplicate id/],
    ['a link to no task', (p) => (p.links[0].to.id = 'nope'), /no task nope/],
    ['a circle', (p) => p.links.push({ ...p.links[0], id: 'lk9', from: p.links[0].to, to: p.links[0].from }), /circle/],
    ['a link up the tree', (p) => (p.links[0].to.id = 't1'), /above it/],
    ['an impossible day', (p) => (p.deadline = '2027-02-30'), /calendar day/],
    ['no working days', (p) => (p.calendar.workingDays = []), /calendar/],
    ['a newer version', (p) => (p.formatVersion = 2), /newer/],
  ]
  it.each(damaged)('refuses %s with the reason', (_name, damage, reason) => {
    const plan = structuredClone(sample())
    damage(plan)
    const read = readWorkplan(plan)
    expect(read.ok).toBe(false)
    expect(!read.ok && read.reason).toMatch(reason)
  })
})
