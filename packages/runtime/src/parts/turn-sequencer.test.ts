import { describe, expect, it } from 'vitest'
import { addUsage, checkTurn, createUsageAccumulator, finishTurn, proceedTurn, runTurnStages, TurnSequencerError, turnPauses, type TurnDesign, type TurnStageHandlers } from './turn-sequencer'

interface State { log: string[]; n: number }
const design: TurnDesign = { stages: [{ id: 'resume', pauses: ['needs_approval'] }, { id: 'classify', pauses: ['needs_clarification', 'needs_approval'] }, { id: 'respond' }] }
const handlers = (extra: Partial<TurnStageHandlers<State, string>> = {}): TurnStageHandlers<State, string> => ({
  resume: async (s) => { s.log.push('resume'); return proceedTurn() },
  classify: async (s) => { s.log.push('classify'); s.n++; return proceedTurn() },
  respond: async (s) => { s.log.push('respond'); return finishTurn(`answer ${s.n}`) },
  ...extra,
})

describe('runTurnStages', () => {
  it('runs the stages in order, lets a stage change the state for the next, and returns the finishing stage', async () => {
    const state: State = { log: [], n: 0 }
    expect(await runTurnStages(design, handlers(), state)).toEqual({ result: 'answer 1', stage: 'respond', ran: ['resume', 'classify', 'respond'] })
    expect(state.log).toEqual(['resume', 'classify', 'respond'])
  })
  it('stops at the first stage that finishes: the early return of a long turn', async () => {
    const state: State = { log: [], n: 0 }
    const run = await runTurnStages(design, handlers({ classify: async () => finishTurn('needs approval') }), state)
    expect(run).toEqual({ result: 'needs approval', stage: 'classify', ran: ['resume', 'classify'] })
    expect(state.log).toEqual(['resume'])
  })
  it('lets an error through unchanged and runs nothing after it', async () => {
    const state: State = { log: [], n: 0 }
    const boom = new Error('down')
    await expect(runTurnStages(design, handlers({ classify: async () => { throw boom } }), state)).rejects.toBe(boom)
    expect(state.log).toEqual(['resume'])
  })
  it('refuses a design whose stages and functions disagree, and a turn nobody finishes', async () => {
    const state: State = { log: [], n: 0 }
    expect(checkTurn(design, { resume: () => 1 })).toEqual(['stage "classify" has no function', 'stage "respond" has no function'])
    expect(checkTurn({ stages: [{ id: 'a' }, { id: 'a' }] }, { a: () => 1 })).toEqual(['stage "a" is listed twice'])
    expect(checkTurn({ stages: [] }, {})).toEqual(['the turn has no stages'])
    expect(checkTurn(design, { ...handlers(), extra: () => 1 })).toEqual(['function "extra" is not a stage of the turn'])
    await expect(runTurnStages(design, { ...handlers(), extra: async () => proceedTurn() }, state)).rejects.toBeInstanceOf(TurnSequencerError)
    await expect(runTurnStages(design, handlers({ respond: async () => proceedTurn() }), state)).rejects.toThrow('No stage finished the turn')
    expect(turnPauses(design)).toEqual(['needs_approval', 'needs_clarification'])
  })
})

describe('usage', () => {
  it('adds token counts, and cost and cached tokens only once reported', () => {
    expect(addUsage(undefined, { inputTokens: 1, outputTokens: 2 })).toEqual({ inputTokens: 1, outputTokens: 2, costUsd: undefined, cachedInputTokens: undefined })
    const acc = createUsageAccumulator()
    expect(acc.total()).toBeUndefined()
    acc.add({ inputTokens: 1, outputTokens: 2 })
    acc.add({ inputTokens: 10, outputTokens: 20, costUsd: 0.5, cachedInputTokens: 4 })
    acc.add({ inputTokens: 100, outputTokens: 200, costUsd: 0.25 })
    expect(acc.total()).toEqual({ inputTokens: 111, outputTokens: 222, costUsd: 0.75, cachedInputTokens: 4 })
  })
})
