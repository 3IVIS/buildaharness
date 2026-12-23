import { describe, expect, it } from 'vitest'
import { createWorkplan } from './model.js'
import { namePlanTasks } from './names.js'
import { applyWorkplanOperations } from './operations.js'

const made = applyWorkplanOperations(createWorkplan('p'), [
  { op: 'add_task', id: 't1', title: 'Office' },
  { op: 'add_task', id: 't3', title: 'Book venue', parentId: 't1' },
], { by: 'person' })

describe('namePlanTasks', () => {
  it('names tasks as the outline does, not by the stored id', () => {
    if (!made.ok) throw new Error('not made')
    expect(namePlanTasks('There is no such task; t3 "Book venue" and t1 exist, t9 does not.', made.plan))
      .toBe('There is no such task; 1.1 "Book venue" and 1 "Office" exist, t9 does not.')
    expect(namePlanTasks('Done with t3.')).toBe('Done with t3.')
  })
})
