import { describe, expect, it } from 'vitest'
import { buildTurnSignals, checkpointProgress, filterNewContradictions } from './harness-turn-signals'

describe('buildTurnSignals', () => {
  it('reads the classification, counts tasks and marks write, execute and unknown tools consequential', () => {
    const s = buildTurnSignals({
      classification: { riskLevel: 'LOW', needsGrounding: true, pushbackOnPriorTurn: false },
      toTaskRisk: (r: string) => (r === 'LOW' ? 'LOW' : 'HIGH'),
      tasks: [{ status: 'COMPLETE' }, { status: 'FAILED' }, { status: 'PENDING' }],
      hasDurablePlan: true,
      toolEffects: { read_file: 'read', write_file: 'write', run_shell_command: 'execute', fetch_url: 'network' },
      exercised: ['read_file', 'read_file'],
      untrustedContentInContext: true,
    })
    expect(s.riskLevel).toBe('LOW')
    expect(s.taskCount).toBe(3)
    expect(s.hasDurablePlan).toBe(true)
    expect([...s.consequentialTools].sort()).toEqual(['run_shell_command', 'write_file'])
    expect([...(s.exercisedTools ?? [])]).toEqual(['read_file'])
    expect(s.needsGrounding).toBe(true)
    expect(s.runState).toBeDefined()
  })
})

describe('filterNewContradictions', () => {
  it('drops a conflict already surfaced and remembers each one kept', async () => {
    const seen = new Set<string>(['a b'])
    const recorded: string[] = []
    const ports = { seen: async () => seen, record: async (s: Set<string>, sig: string) => { s.add(sig); recorded.push(sig) }, has: (s: Set<string>, sig: string) => s.has(sig) }
    const statements = new Map([['1', 'a'], ['2', 'b']])
    const out = await filterNewContradictions([{ beliefIds: ['2', '1'] }, { beliefIds: ['3', '1'] }, { beliefIds: ['3', '1'] }], statements, ports)
    expect(out).toEqual([{ beliefIds: ['3', '1'] }])
    expect(recorded).toEqual(['3 a'])
  })
})

describe('checkpointProgress', () => {
  const cp = { progress: { stepsUsed: 2, nodeExecutionOrder: ['a', 'b'] }, runState: { taskGraph: { tasks: [{ id: 't', status: 'COMPLETE' }] } } }
  it('reports the latest node, and the plan only when there is one', () => {
    expect(checkpointProgress(cp, { maxSteps: 5, hasPlan: false, planPosition: () => 'x' })).toEqual({ stepsUsed: 2, maxSteps: 5, currentNode: 'b', planPosition: undefined, planTasks: undefined })
    expect(checkpointProgress(cp, { maxSteps: 5, hasPlan: true, planPosition: () => 'pos' })).toEqual({ stepsUsed: 2, maxSteps: 5, currentNode: 'b', planPosition: 'pos', planTasks: [{ id: 't', status: 'COMPLETE' }] })
    expect(checkpointProgress(cp, { maxSteps: 5, hasPlan: true, planPosition: () => null }).planPosition).toBeUndefined()
  })
})
