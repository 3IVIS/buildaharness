import { describe, expect, it } from 'vitest'
import { createRoutine } from './model.js'
import type { RoutineRun } from './model.js'
import { routineOverview } from './overview.js'

const now = new Date(2026, 11, 23, 12).getTime()
const run = (over: Partial<RoutineRun>): RoutineRun => ({ formatVersion: 1, id: 'x', routineId: 'a', revision: 0, trigger: 'person', state: 'done', startedAt: now, steps: [], ...over })

describe('routineOverview', () => {
  it('sorts by name and counts what is on, waiting and spent today', () => {
    const a = createRoutine({ id: 'a', name: 'Zed' })
    const b = { ...createRoutine({ id: 'b', name: 'Alpha' }), on: true }
    const view = routineOverview([a, b], [run({ state: 'waiting_for_approval', costUsd: 0.1 }), run({ costUsd: 0.2, startedAt: now - 48 * 3_600_000 })], now)
    expect(view.rows.map((r) => [r.name, r.waiting])).toEqual([['Alpha', 0], ['Zed', 1]])
    expect({ on: view.on, waiting: view.waiting, todayUsd: view.todayUsd }).toEqual({ on: 1, waiting: 1, todayUsd: 0.1 })
  })

  it('counts nothing for runs of routines that are not listed', () => {
    expect(routineOverview([createRoutine({ id: 'b', name: 'B' })], [run({ state: 'waiting_for_approval' })], now).waiting).toBe(0)
  })
})
