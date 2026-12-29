import { describe, expect, it, vi } from 'vitest'
import { createBackendToolOptions, createToolStepWiring, type ToolStepDebugEntry } from './tool-step-wiring'

const call = { id: 'c1', name: 'read_file', input: { path: 'a.txt' } }

function wiring(extra: Partial<Parameters<typeof createToolStepWiring>[0]> = {}) {
  const steps: unknown[] = []
  const traces: unknown[] = []
  const logs: ToolStepDebugEntry[] = []
  const sources: unknown[] = []
  const w = createToolStepWiring({
    sessionId: 's1', onToolStep: (s) => steps.push(s), summarize: (t) => `do ${t}`,
    trace: (e) => traces.push(e), debugLog: (e) => logs.push(e), keepSource: (t, i, x) => sources.push([t, i, x]), ...extra,
  })
  return { w, steps, traces, logs, sources }
}

describe('tool_step_wiring', () => {
  it('reports a step, then a denial of it with the reason', () => {
    const { w, steps } = wiring()
    w.reportStep('read_file', { path: 'a' })
    w.reportDenied('read_file', { path: 'a' }, 'no')
    expect(steps).toEqual([{ tool: 'read_file', input: { path: 'a' }, summary: 'do read_file' }, { tool: 'read_file', input: { path: 'a' }, summary: 'do read_file', deniedReason: 'no' }])
  })
  it('traces, logs and keeps a source for a success; truncates the log', () => {
    const { w, traces, logs, sources } = wiring({ debugChars: 3 })
    w.hooks.succeeded(call, 'abcdef')
    expect(traces).toEqual([{ kind: 'tool_call', tool: 'read_file', ok: true }])
    expect(logs[0].content).toBe('read_file({"path":"a.txt"}) →\nabc\n… (truncated, 6 chars total)')
    expect(sources).toEqual([['read_file', { path: 'a.txt' }, 'abcdef']])
  })
  it('logs a failure and traces it; a refusal and a rejected staging trace as failed', () => {
    const logFailure = vi.fn()
    const { w, traces, logs } = wiring({ logFailure })
    w.hooks.failed(call, new Error('x'), 'Error: x')
    w.hooks.refused(call)
    w.hooks.stagingRejected(call)
    w.hooks.note('hello')
    expect(logFailure).toHaveBeenCalledOnce()
    expect(traces).toEqual([{ kind: 'tool_call', tool: 'read_file', ok: false }, { kind: 'tool_call', tool: 'read_file', ok: false }, { kind: 'tool_call', tool: 'read_file', ok: false }])
    expect(logs).toEqual([{ kind: 'tool_call', sessionId: 's1', content: 'read_file({"path":"a.txt"}) → Error: x' }, { kind: 'note', sessionId: 's1', content: 'hello' }])
  })
  it('records outcomes only when a recorder is given', () => {
    const record = vi.fn()
    wiring().w.hooks.outcome({ call, ok: true, text: 't' })
    wiring({ recordOutcome: record }).w.hooks.outcome({ call, ok: true, text: 't' })
    expect(record).toHaveBeenCalledOnce()
  })
})

describe('backend tool options', () => {
  function options(over: Partial<Parameters<typeof createBackendToolOptions>[0]> = {}) {
    const { w, steps, sources } = wiring()
    const executed: string[] = []
    const outcomes: unknown[] = []
    const o = createBackendToolOptions({
      model: 'm', showSteps: true, wiring: w,
      gate: (tool) => (tool === 'bad' ? { decision: 'deny', reason: 'nope' } : { decision: 'allow', reason: '' }),
      served: [{ tools: ['recall'], enabled: () => true, asSource: false }, { tools: ['fetch_url'], enabled: () => true, asSource: true }, { tools: ['off'], enabled: () => false, asSource: true }],
      execute: async (t) => { executed.push(t); return `r:${t}` },
      keepSource: (t, i, x) => sources.push([t, x]),
      recordOutcome: (x) => outcomes.push(x),
      ...over,
    })
    return { o, steps, sources, executed, outcomes }
  }
  it('allows, or denies with the reason after reporting the denial', async () => {
    const { o, steps } = options()
    expect(await o.onToolProposal?.('ok', {})).toEqual({ decision: 'allow' })
    expect(await o.onToolProposal?.('bad', {})).toEqual({ decision: 'deny', reason: 'nope' })
    expect(steps).toHaveLength(1)
  })
  it('serves the listed tools on this side, keeps a source only for those that are one, and declines the rest', async () => {
    const { o, sources, executed } = options()
    expect(await o.onToolExecute?.('recall', {})).toBe('r:recall')
    expect(await o.onToolExecute?.('fetch_url', {})).toBe('r:fetch_url')
    expect(await o.onToolExecute?.('off', {})).toBeUndefined()
    expect(await o.onToolExecute?.('other', {})).toBeUndefined()
    expect(executed).toEqual(['recall', 'fetch_url'])
    expect(sources).toEqual([['fetch_url', 'r:fetch_url']])
  })
  it('reports a missing file as a negative outcome that is not a fault, and always keeps the source', async () => {
    const { o, outcomes, sources } = options()
    await o.onToolResult?.('read_file', { path: 'x' }, 'none', false, true)
    await o.onToolResult?.('read_file', { path: 'x' }, 'boom', false)
    expect(outcomes).toEqual([
      { call: { name: 'read_file', input: { path: 'x' } }, ok: true, negative: true, text: 'none' },
      { call: { name: 'read_file', input: { path: 'x' } }, ok: false, negative: false, text: 'boom' },
    ])
    expect(sources).toHaveLength(2)
  })
})

describe('a failed tool call', () => {
  it('is logged as one line, without a stack trace', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { hooks } = createToolStepWiring({ keepSource: () => {} } as never)
    hooks.failed!({ name: 'read_file', input: {} } as never, new Error('no such file'), 'Error')
    expect(logged.mock.calls).toEqual([['[tool call failed] read_file: no such file']])
    logged.mockRestore()
  })
})
