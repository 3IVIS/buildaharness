import { describe, it, expect } from 'vitest'
import { isPlanStuck, parsePlanQuestionRouting, parseStuckPlanResume, planTasksForRun, renderPlanStateBlock, renderPlanStopNote, renderStuckPlanNudge, shouldRoutePlanQuestion, shouldSetAsideStuckPlan } from './plan-question'
import type { PlanRecordBase, PlanTaskBase } from './plans'

const task = (id: string, status: PlanTaskBase['status'], extra: Partial<PlanTaskBase> = {}): PlanTaskBase => ({ id, description: `Step ${id}`, depends_on: [], status, ...extra })
const plan = (tasks: PlanTaskBase[]): PlanRecordBase => ({ templateName: null, successCriteria: 'Ship.', tasks, mode: 'active', executingOnPlan: true, updatedAt: 'u' })
const stuck = plan([task('1', 'COMPLETE'), task('2', 'FAILED', { statusNote: 'no output' }), task('3', 'FAILED', { cancelled: true }), task('4', 'PENDING')])
const healthy = plan([task('1', 'COMPLETE'), task('2', 'PENDING')])

describe('plan_question', () => {
  it('reads the routing setting', () => {
    expect(['', undefined, 'stuck', 'garbage'].map(parsePlanQuestionRouting)).toEqual(['stuck', 'stuck', 'stuck', 'stuck'])
    expect(['always', 'ON', ' 1 ', 'true', 'enabled'].map(parsePlanQuestionRouting)).toEqual(Array(5).fill('always'))
    expect(['0', 'False', 'off', 'no', 'disabled'].map(parsePlanQuestionRouting)).toEqual(Array(5).fill('off'))
    expect([undefined, '', 'x', 'ON'].map(parseStuckPlanResume)).toEqual([true, true, true, true])
    expect(['0', 'off'].map(parseStuckPlanResume)).toEqual([false, false])
  })

  it('stuck means a failed step that was not skipped', () => {
    expect(isPlanStuck(stuck)).toBe(true)
    expect(isPlanStuck(healthy)).toBe(false)
    expect(isPlanStuck(plan([task('1', 'FAILED', { cancelled: true })]))).toBe(false)
  })

  it('routes a plan question by mode; sets a stuck plan aside only on an explicit "does not continue"', () => {
    const route = (mode: 'off' | 'stuck' | 'always', p: PlanRecordBase | null, q: boolean | undefined) => shouldRoutePlanQuestion({ mode, plan: p, isPlanQuestion: q })
    expect([route('stuck', stuck, true), route('stuck', healthy, true), route('always', healthy, true), route('off', stuck, true), route('always', null, true), route('always', stuck, undefined)]).toEqual([true, false, true, false, false, false])
    const aside = (continuesPlan: boolean | undefined, q?: boolean) => shouldSetAsideStuckPlan({ enabled: true, plan: stuck, isPlanQuestion: q, continuesPlan })
    expect([aside(false), aside(true), aside(undefined), aside(false, true)]).toEqual([true, false, false, false])
    expect(shouldSetAsideStuckPlan({ enabled: false, plan: stuck, isPlanQuestion: false, continuesPlan: false })).toBe(false)
  })

  it('puts a failed step back to pending for a run, with the reason, and leaves the rest', () => {
    const out = planTasksForRun(stuck.tasks)
    expect(out[1]).toMatchObject({ status: 'PENDING', description: 'Step 2 (the previous attempt was not accepted: no output)' })
    expect(out[2]).toBe(stuck.tasks[2])
    expect(planTasksForRun([task('9', 'FAILED')])[0].description).toBe('Step 9 (retrying a step that failed)')
    expect(stuck.tasks[1].status).toBe('FAILED')
  })

  it('renders the state block, nudge and stop note from the record', () => {
    const block = renderPlanStateBlock(stuck)
    expect(block).toContain('Progress: 1 of 3 steps done.')
    expect(block).toContain('- [FAILED] Step 2 — not accepted because: no output')
    expect(block).toContain('- [cancelled] Step 3')
    expect(block).toContain('the plan is stuck there')
    expect(renderPlanStateBlock(healthy)).not.toContain('stuck')
    expect(renderStuckPlanNudge(stuck)).toContain('- Step 2 — not accepted because: no output')
    expect(renderPlanStopNote(stuck, undefined)).toBe('')
    expect(renderPlanStopNote(stuck, { '2': 'bad', '3': 'ignored: cancelled' })).toContain('this step was not accepted as done.\n- Step 2: bad\n')
    expect(renderPlanStopNote(stuck, { '1': 'a', '2': 'b' })).toContain('these steps were')
  })
})
