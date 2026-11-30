import { describe, expect, it } from 'vitest'
import { createExecutionContext } from './context'
import type { ILLMClient } from './llm-client'
import { mapList } from './map-list'
import type { NodeCall, NodeHost } from './node-host'
import { progressNodeEvent, progressOf, progressText, type ProgressEvent } from './progress'
import { FlowRuntime } from './runtime'

describe('progress', () => {
  it('reads as one line', () => {
    expect(progressText({ kind: 'count', label: 'Reviewing mail', done: 3, total: 10 })).toBe('Reviewing mail: 3 of 10')
    expect(progressText({ kind: 'count', label: 'Checking', done: 12, total: 10, failed: 2 })).toBe('Checking: 10 of 10 (2 failed)')
    expect(progressText({ kind: 'stage', label: 'Asking' })).toBe('Asking')
    expect(progressText({ kind: 'stage', label: 'Applying', detail: '2 changes' })).toBe('Applying: 2 changes')
  })

  it("only reads progress out of a node event that carries it", () => {
    const p: ProgressEvent = { kind: 'stage', label: 'x' }
    expect(progressOf(progressNodeEvent(p))).toEqual(p)
    expect(progressOf({ type: 'trace', data: p })).toBeUndefined()
    expect(progressOf({ type: 'progress', data: 'half' })).toBeUndefined()
    expect(progressOf({ type: 'progress', data: { kind: 'count', label: 'x', done: 1 } })).toBeUndefined()
    expect(progressOf({ type: 'progress', data: { kind: 'other', label: 'x' } })).toBeUndefined()
  })

  it('mapList counts from 0 and includes failed items', async () => {
    const seen: ProgressEvent[] = []
    await mapList([1, 2, 3], { progress: { label: 'Items', emit: (p) => seen.push(p) } }, async (n) => {
      if (n === 2) throw new Error('no')
    })
    expect(seen.map(progressText)).toEqual(['Items: 0 of 3', 'Items: 1 of 3', 'Items: 2 of 3 (1 failed)', 'Items: 3 of 3 (1 failed)'])
  })

  it('reaches a surface from a node while the flow runs', async () => {
    const nodes: NodeHost = {
      check: () => [],
      run: async (call: NodeCall) => {
        await mapList(['a', 'b'], { signal: call.signal, progress: { label: 'Items', emit: (p) => call.emit(progressNodeEvent(p)) } }, async (x) => x)
        return {}
      },
    }
    const context = createExecutionContext({ llmClient: {} as ILLMClient, nodes })
    const lines: string[] = []
    context.eventBus.subscribe('node:event', (e) => {
      const p = progressOf(e.event)
      if (p) lines.push(`${e.nodeId} ${progressText(p)}`)
    })
    await new FlowRuntime().execute({
      spec_version: '1.0.0',
      id: 'progress-flow',
      nodes: [{ id: 'input', type: 'input' }, { id: 'step', type: 'registered_node', node_id: 'x.step', node_version: 1 }, { id: 'output', type: 'output' }],
      edges: [{ type: 'direct', from: 'input', to: 'step' }, { type: 'direct', from: 'step', to: 'output' }],
    }, {}, context)
    expect(lines).toEqual(['step Items: 0 of 2', 'step Items: 1 of 2', 'step Items: 2 of 2'])
  })
})
