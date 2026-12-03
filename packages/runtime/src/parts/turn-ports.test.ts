import { describe, it, expect } from 'vitest'
import { applyStandingConstraints, routeActivePlanMode, routePlanAutoEntry, selectGoalScope, type SessionPort, type GoalPort } from './turn-ports'

function session(over: Partial<SessionPort> = {}): SessionPort & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    appendMessage: async () => undefined,
    planModeActive: async () => true,
    enterPlanMode: async (s, t) => { calls.push(`enter:${s}:${t}`) },
    exitPlanMode: async () => undefined,
    standingConstraints: async () => ['rule one'],
    recordConstraints: async (_s, r) => { calls.push(`record:${r.join('|')}`) },
    liftConstraints: async (_s, p) => { calls.push(`lift:${p.join(',')}`) },
    ...over,
  }
}

describe('applyStandingConstraints', () => {
  it('lifts first, then records only the lasting rules, and returns the rules in force', async () => {
    const s = session()
    const inForce = await applyStandingConstraints(s, 'a', { liftedConstraints: [2], statedConstraints: ['x', 'y', 'z'], lastingConstraints: [1, 3] })
    expect(s.calls).toEqual(['lift:2', 'record:x|z'])
    expect(inForce).toEqual(['rule one'])
  })
  it('keeps every stated rule when the classifier omitted lastingConstraints', async () => {
    const s = session()
    await applyStandingConstraints(s, 'a', { statedConstraints: ['x', 'y'] })
    expect(s.calls).toEqual(['record:x|y'])
  })
  it('writes nothing for an empty classification', async () => {
    const s = session()
    await applyStandingConstraints(s, 'a', { statedConstraints: [], liftedConstraints: [] })
    expect(s.calls).toEqual([])
  })
})

describe('selectGoalScope', () => {
  it('saves the tree only when the selection switched', async () => {
    const saved: unknown[] = []
    const goals: GoalPort<any> = { load: async () => null, empty: () => ({ threads: [] }), save: async (_s, r) => { saved.push(r) } }
    expect(await selectGoalScope(goals, 's', () => ({ switched: false, record: { threads: [] }, activeThreadId: 't1' }))).toBe('t1')
    expect(saved).toHaveLength(0)
    expect(await selectGoalScope(goals, 's', () => ({ switched: true, record: { threads: [1] }, activeThreadId: null }))).toBeUndefined()
    expect(saved).toHaveLength(1)
  })
})

describe('plan stage routing', () => {
  it('active plan mode takes the turn unless the drafting call falls through', async () => {
    expect(await routeActivePlanMode({ session: session(), sessionId: 's', draft: async () => 'result' })).toBe('result')
    expect(await routeActivePlanMode({ session: session(), sessionId: 's', draft: async () => ({ fallThrough: true }) })).toBeUndefined()
    let drafted = false
    expect(await routeActivePlanMode({ session: session({ planModeActive: async () => false }), sessionId: 's', draft: async () => { drafted = true; return 'x' } })).toBeUndefined()
    expect(drafted).toBe(false)
  })
  it('auto entry needs the switch, no active plan and a plan-shaped message', async () => {
    const base = { planActive: false, planShaped: true, sessionId: 's', threadId: 't', onEntered: () => undefined, draft: async () => 'drafted' }
    for (const off of [{ enabled: false }, { enabled: true, planActive: true }, { enabled: true, planShaped: false }]) {
      const s = session()
      expect(await routePlanAutoEntry({ enabled: true, ...base, ...off, session: s })).toBeUndefined()
      expect(s.calls).toEqual([])
    }
    const s = session()
    expect(await routePlanAutoEntry({ ...base, enabled: true, session: s })).toBe('drafted')
    expect(s.calls).toEqual(['enter:s:t'])
    expect(await routePlanAutoEntry({ ...base, enabled: true, session: session(), draft: async () => ({ fallThrough: true }) })).toBeUndefined()
  })
})
