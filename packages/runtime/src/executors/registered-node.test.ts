import { describe, it, expect, vi } from 'vitest'
import { FlowRuntime } from '../runtime'
import { createExecutionContext } from '../context'
import type { NodeCall, NodeHost } from '../node-host'
import type { ILLMClient } from '../llm-client'

const spec = {
  spec_version: '1.0.0',
  id: 'host-flow',
  nodes: [
    { id: 'input', type: 'input' },
    { id: 'step', type: 'registered_node', node_id: 'x.step', node_version: 1, input_map: { name: '$.state.name', missing: '$.state.nope' }, output_map: { text: 'greeting' } },
    { id: 'output', type: 'output' },
  ],
  edges: [
    { type: 'direct', from: 'input', to: 'step' },
    { type: 'direct', from: 'step', to: 'output' },
  ],
}

const llmClient = {} as ILLMClient
const host = (over: Partial<NodeHost> = {}): NodeHost => ({ check: () => [], run: async () => ({ text: 'hi' }), ...over })

describe('registered_node in the runtime', () => {
  it('maps state to input, output to state, and forwards node events', async () => {
    const calls: NodeCall[] = []
    const run = async (call: NodeCall) => {
      calls.push(call)
      call.emit({ type: 'progress', data: 'half' })
      return { text: 'hi' }
    }
    const context = createExecutionContext({ llmClient, nodes: host({ run }) })
    const events: unknown[] = []
    context.eventBus.subscribe('node:event', (e) => events.push(e))
    const state = await new FlowRuntime().execute(spec, { name: 'Ada' }, context)
    expect(state.get('greeting')).toBe('hi')
    expect(calls[0]).toMatchObject({ nodeId: 'x.step', version: 1, config: {} })
    expect(calls[0].input).toEqual({ name: 'Ada' })
    expect(events).toEqual([{ type: 'node:event', nodeId: 'step', event: { type: 'progress', data: 'half' } }])
  })

  it('runs nothing when the host reports a wiring problem', async () => {
    const run = vi.fn(async () => ({}))
    const context = createExecutionContext({ llmClient, nodes: host({ check: () => ['node "step": wrong'], run }) })
    const started: string[] = []
    context.eventBus.subscribe('node:start', (e) => started.push(e.nodeId))
    await expect(new FlowRuntime().execute(spec, {}, context)).rejects.toThrow('Flow "host-flow" is mis-wired:\n- node "step": wrong')
    expect(started).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses the flow when no registry was supplied', async () => {
    await expect(new FlowRuntime().execute(spec, {}, createExecutionContext({ llmClient }))).rejects.toThrow('no node registry was supplied')
  })

  it('never retries a node, even for an error other nodes retry', async () => {
    const run = vi.fn(async (): Promise<Record<string, unknown>> => {
      throw new TypeError('network down')
    })
    const context = createExecutionContext({ llmClient, nodes: host({ run }), retryConfig: { delayBaseMs: 0 } })
    await expect(new FlowRuntime().execute(spec, {}, context)).rejects.toThrow('Execution failed at node "step"')
    expect(run).toHaveBeenCalledTimes(1)
  })
})
