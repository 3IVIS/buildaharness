import { describe, expect, it } from 'vitest'
import { createEntryStages, type EntryStagePorts, type EntryStageState } from './turn-entry-stages'
import type { SessionPort } from './turn-ports'

type R = { status: string }
interface State extends EntryStageState { opts: unknown }
const mk = (options: EntryStageState['options'] = {}): State => ({ userMessage: 'hello', options, sessionId: 's', goalThreadId: undefined, opts: undefined })

function make(over: Partial<EntryStagePorts<State, R>> = {}, planMode = false) {
  const log: string[] = []
  const session = { planModeActive: async () => planMode, enterPlanMode: async () => { log.push('enter') } } as unknown as SessionPort
  const ports: EntryStagePorts<State, R> = {
    session,
    selectGoalScope: async () => { log.push('scope'); return 'thread-1' },
    resolveAction: async (_c, id) => { log.push(`action ${id}`); return { status: 'ok' } },
    completeGoalThread: async () => { log.push('complete') },
    isDraftingAsk: async (_c, id) => id === 'draft',
    resolveDraftingAsk: () => ({ status: 'drafted' }),
    resolveAsk: async (_c, id) => (id === 'fall' ? { fallThrough: true, answerText: 'the answer' } : { status: 'asked' }),
    resolvePlanApproval: async (_c, id) => (id === 'fall' ? { fallThrough: true } : { status: 'plan decided' }),
    draftActive: async () => ({ status: 'plan drafted' }),
    autoEntry: { enabled: true, planActive: () => false, planShaped: () => true, onEntered: () => { log.push('entered') }, draft: async () => ({ status: 'auto drafted' }) },
    ...over,
  }
  return { stages: createEntryStages(ports), log }
}

describe('createEntryStages', () => {
  it('selects a goal thread only when the call carries a steering channel', async () => {
    const { stages, log } = make()
    const without = mk()
    expect(await stages.goal_scope(without)).toEqual({ done: false })
    expect(without.goalThreadId).toBeUndefined()
    const withChannel = mk({ steeringChannel: {} })
    await stages.goal_scope(withChannel)
    expect(withChannel.goalThreadId).toBe('thread-1')
    expect(log).toEqual(['scope'])
  })
  it('resumes a staged action and completes the goal thread once an approved action finished ok', async () => {
    const { stages, log } = make()
    expect(await stages.resume_action(mk())).toEqual({ done: false })
    expect(await stages.resume_action(mk({ pendingActionId: 'a1', approved: true }))).toEqual({ done: true, result: { status: 'ok' } })
    expect(log).toEqual(['action a1', 'complete'])
  })
  it('resolves a clarification, or hands its answer to the ordinary turn as the message', async () => {
    const { stages } = make()
    expect(await stages.resume_clarification(mk({ pendingClarificationId: 'draft' }))).toEqual({ done: true, result: { status: 'drafted' } })
    expect(await stages.resume_clarification(mk({ pendingClarificationId: 'q' }))).toEqual({ done: true, result: { status: 'asked' } })
    const handOff = mk({ pendingClarificationId: 'fall' })
    expect(await stages.resume_clarification(handOff)).toEqual({ done: false })
    expect(handOff.userMessage).toBe('the answer')
  })
  it('finishes on a plan approval result and goes on after a fall-through', async () => {
    const { stages } = make()
    expect(await stages.resume_plan_approval(mk({ planApprovalId: 'p' }))).toEqual({ done: true, result: { status: 'plan decided' } })
    expect(await stages.resume_plan_approval(mk({ planApprovalId: 'fall' }))).toEqual({ done: false })
    expect(await stages.resume_plan_approval(mk())).toEqual({ done: false })
  })
  it('plan mode takes the turn only while drafting is the exclusive mode', async () => {
    expect(await make({}, true).stages.plan_mode(mk())).toEqual({ done: true, result: { status: 'plan drafted' } })
    expect(await make({}, false).stages.plan_mode(mk())).toEqual({ done: false })
    expect(await make({ draftActive: async () => ({ fallThrough: true }) }, true).stages.plan_mode(mk())).toEqual({ done: false })
  })
  it('enters plan mode for a plan-shaped message only when switched on and no plan is active', async () => {
    const on = make()
    expect(await on.stages.plan_gate(mk())).toEqual({ done: true, result: { status: 'auto drafted' } })
    expect(on.log).toEqual(['enter', 'entered'])
    expect(await make({ autoEntry: { enabled: false, planActive: () => false, planShaped: () => true, onEntered: () => undefined, draft: async () => ({ status: 'x' }) } }).stages.plan_gate(mk())).toEqual({ done: false })
    expect(await make({ autoEntry: { enabled: true, planActive: () => true, planShaped: () => true, onEntered: () => undefined, draft: async () => ({ status: 'x' }) } }).stages.plan_gate(mk())).toEqual({ done: false })
  })
})
