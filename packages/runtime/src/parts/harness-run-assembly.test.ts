import { describe, expect, it, vi } from 'vitest'
import { assembleHarnessRunOptions, type HarnessRunAssemblyPorts } from './harness-run-assembly'

type Ev = { kind: 'layer_activity'; layer: string; fired: boolean; reason: string }
function ports(over: Partial<HarnessRunAssemblyPorts<Ev, string>> = {}): HarnessRunAssemblyPorts<Ev, string> {
  return {
    initialTasks: [], maxSteps: 7, factExtractor: undefined, complexitySignal: undefined, layerPolicy: undefined,
    hooks: { failurePlan: 'F', live: () => 'L', enabled: (layer, plan) => `${layer}:${plan}` === 'failure_match:F' },
    switches: [['skipVerification', true], ['retryFailedTask', false]],
    supervisor: { on: false, decide: async () => null },
    changeReviewFacts: [{ statement: 'f' }], askMode: false, onUpdateChannelError: () => undefined,
    checks: {}, gates: {},
    ...over,
  }
}

describe('harness_run_assembly', () => {
  it('keeps keys of switches and gated-off checks present with undefined, and in a fixed order', () => {
    const opts = assembleHarnessRunOptions(ports())
    expect(opts.skipVerification).toBe(true)
    expect('retryFailedTask' in opts && opts.retryFailedTask === undefined).toBe(true)
    expect('contradictionChecker' in opts && opts.contradictionChecker === undefined).toBe(true)
    expect('supervisorDecider' in opts && opts.supervisorDecider === undefined).toBe(true)
    expect('semanticHypotheses' in opts).toBe(false)
    expect(opts.max_steps).toBe(7)
    expect(opts.askMode).toBe('disabled')
    expect(Object.keys(opts).slice(0, 8)).toEqual(['initialTasks', 'max_steps', 'factExtractor', 'complexitySignal', 'layerPolicy', 'reevaluateLayerPolicy', 'hookEnabled', 'onLayerActivity'])
  })
  it('reads a check only while its gate holds', () => {
    const contradiction = vi.fn()
    const opts = assembleHarnessRunOptions(ports({ checks: { contradiction: contradiction as never }, gates: { contradiction: true } }))
    expect(opts.contradictionChecker).toBe(contradiction)
  })
  it('asks the failure plan for failure_match and the live plan for the rest', () => {
    const opts = assembleHarnessRunOptions(ports())
    expect(opts.hookEnabled?.('failure_match' as never)).toBe(true)
    expect(opts.hookEnabled?.('change_review' as never)).toBe(false)
  })
  it('reports supervisor decisions and questions, and update check errors, on the app channel', () => {
    const events: Ev[] = []
    const errors: string[] = []
    const opts = assembleHarnessRunOptions(ports({ emit: (e) => events.push(e), supervisor: { on: true, decide: async () => null }, askMode: true, onUpdateChannelError: (m) => errors.push(m) }))
    opts.onSupervisorDirective?.({ action: 'CONTINUE', rationale: 'ok' } as never)
    opts.onSupervisorDirective?.({ action: 'ASK_USER', rationale: 'why' } as never)
    opts.askUser?.({ question: 'q?' } as never)
    opts.onUpdateChannelError?.(new Error('x'))
    expect(events.map((e) => [e.fired, e.reason])).toEqual([[false, 'CONTINUE: ok'], [true, 'ASK_USER: why'], [true, 'ASK_USER: q?']])
    expect(opts.askMode).toBe('enabled')
    expect(errors).toEqual(['mid-turn update check failed: x'])
  })
})
