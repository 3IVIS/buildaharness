import { describe, expect, it } from 'vitest'
import { EscalationHalt } from '@buildaharness/harness'
import { harnessStageInputs, runHarnessStageWithPorts, type HarnessStagePorts } from './harness-stage-ports'

type Out = { status: 'paused'; checkpoint: string } | { status: 'done'; result: string }
interface Stop { id: string }

function make(over: Partial<HarnessStagePorts<Out, string, string, number, number, Stop>> = {}, reads: Partial<HarnessStagePorts<Out, string, string, number, number, Stop>['reads']> = {}) {
  const log: string[] = []
  const ports: HarnessStagePorts<Out, string, string, number, number, Stop> = {
    reads: { sources: ['a'], batchBudgetTrace: undefined, ...reads },
    run: async (sources) => { log.push(`run ${sources?.join(',')}`); return { status: 'done', result: 'r' } },
    usageTotal: () => 9,
    onUsage: () => undefined,
    buildPaused: async (b, o) => `paused ${o.checkpoint} ${b.sources?.join(',')}`,
    buildSuccess: async (b, o) => `ok ${o.status === 'done' ? o.result : ''} ${b.sources?.join(',') ?? '-'} ${b.batchBudgetTrace ?? '-'} ${b.usageTotal}`,
    undrainedReview: () => undefined,
    withReviewNotice: (r, n) => `${r} +${n}`,
    askModeEnabled: false,
    stageQuestions: () => 'asked',
    escalated: () => 'escalated',
    asLoopStop: (e) => (e instanceof Error && e.message === 'stop' ? { id: 'p1' } : undefined),
    beforeStopResult: async (s) => { log.push(`before ${s.id}`) },
    stopResult: (s) => `stopped ${s.id}`,
    cleanup: () => { log.push('cleanup') },
    ...over,
  }
  return { ports, log }
}

describe('harnessStageInputs', () => {
  it('runs with the sources read and builds the success result with the reads and usage', async () => {
    const t = make()
    expect(await runHarnessStageWithPorts(t.ports)).toBe('ok r a - 9')
    expect(t.log).toEqual(['run a', 'cleanup'])
  })
  it('reads back what a proposer gathered after the run (an empty list means none)', async () => {
    const t = make({}, { proposedSources: [], proposedBatchBudget: () => 4 })
    expect(await runHarnessStageWithPorts(t.ports)).toBe('ok r - 4 9')
    const u = make({}, { proposedSources: ['x', 'y'] })
    expect(await runHarnessStageWithPorts(u.ports)).toBe('ok r x,y - 9')
  })
  it('builds a paused result and adds the review notice only when one was not drained', async () => {
    const t = make({ run: async () => ({ status: 'paused', checkpoint: 'c' }), undrainedReview: () => 'look' })
    expect(await runHarnessStageWithPorts(t.ports)).toBe('paused c a +look')
  })
  it('stages questions only with ask mode on, otherwise escalates', async () => {
    const halt = new EscalationHalt({ reason: 'stuck', questions: [{ question: 'q?' }] } as never)
    const off = make({ run: async () => { throw halt } })
    expect(await runHarnessStageWithPorts(off.ports)).toBe('escalated')
    const on = make({ run: async () => { throw halt }, askModeEnabled: true })
    expect(await runHarnessStageWithPorts(on.ports)).toBe('asked')
  })
  it('a tool loop stop does its before step, then builds the stop result; cleanup runs last', async () => {
    const t = make({ run: async () => { throw new Error('stop') } })
    expect(await runHarnessStageWithPorts(t.ports)).toBe('stopped p1')
    expect(t.log).toEqual(['before p1', 'cleanup'])
  })
  it('any other error goes out unchanged after the cleanup', async () => {
    const t = make({ run: async () => { throw new Error('boom') } })
    await expect(runHarnessStageWithPorts(t.ports)).rejects.toThrow('boom')
    expect(t.log).toEqual(['cleanup'])
    expect(typeof harnessStageInputs(t.ports).run).toBe('function')
  })
})
