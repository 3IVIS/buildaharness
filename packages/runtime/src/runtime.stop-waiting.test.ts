import { describe, it, expect } from 'vitest'
import { createExecutionContext } from './context'
import { AbortedError } from './errors'
import type { ILLMClient } from './llm-client'
import { FlowRuntime } from './runtime'

const flow = {
  spec_version: '1.0.0',
  id: 'waits',
  name: 'waits',
  state_schema: { type: 'object', properties: {} },
  nodes: [{ id: 'in', type: 'input' }, { id: 'ask', type: 'hitl_breakpoint', prompt: 'ok?' }, { id: 'out', type: 'output' }],
  edges: [
    { type: 'direct', from: 'in', to: 'ask' },
    { type: 'direct', from: 'ask', to: 'out' },
  ],
}

describe('stop while a person is being waited for', () => {
  it('ends a run that waits at a breakpoint', async () => {
    const context = createExecutionContext({ llmClient: {} as ILLMClient })
    context.eventBus.subscribe('flow:paused', () => queueMicrotask(() => context.abortController.abort()))
    await expect(new FlowRuntime().execute(flow, {}, context)).rejects.toBeInstanceOf(AbortedError)
    expect(context.hitlResolvers.size).toBe(0)
  })
})
