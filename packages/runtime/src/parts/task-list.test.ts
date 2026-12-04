import { describe, expect, it } from 'vitest'
import { toTaskList } from './task-list'

describe('task list', () => {
  it('uses the own risk level, else the fallback, and keeps statuses', () => {
    const tasks = toTaskList(
      [
        { id: 'a', description: 'x', depends_on: [] },
        { id: 'b', description: 'y', depends_on: ['a'], status: 'COMPLETE', riskLevel: 'HIGH' },
      ],
      (d) => (d === 'x' ? 'MEDIUM' : 'LOW'),
    )
    expect(tasks[0]).toMatchObject({ status: 'PENDING', risk_level: 'MEDIUM', abstraction_level: 0, assigned_strategy: null, parallel_write_domains: [] })
    expect(tasks[1]).toMatchObject({ status: 'COMPLETE', risk_level: 'HIGH', depends_on: ['a'] })
  })
  it('takes a flat fallback', () => {
    expect(toTaskList([{ id: 'a', description: 'x', depends_on: [] }], 'LOW')[0].risk_level).toBe('LOW')
  })
})
