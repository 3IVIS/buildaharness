import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { defineNode } from './index'

const send = defineNode({
  id: 'test.send',
  version: 1,
  description: 'test node',
  kind: 'code',
  effects: { level: 'irreversible', network: [], storage: [] },
  approval: 'required',
  budget: { modelCalls: 0, timeMs: 1000 },
  events: [],
  support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
  input: z.object({}),
  output: z.object({}),
  failure: 'closed',
  ports: [],
  run: async () => {
    throw new Error('must not run')
  },
})

describe('stop while an approval is open', () => {
  it('ends the node without running it, with no answer given', async () => {
    const stop = new AbortController()
    let opened!: () => void
    const asked = new Promise<void>((resolve) => (opened = resolve))
    // nobody ever answers
    const run = send({}, { signal: stop.signal, approve: () => new Promise<boolean>(() => opened()) })
    const rejected = expect(run).rejects.toThrow('stopped by the test')
    await asked
    stop.abort(new Error('stopped by the test'))
    await rejected
  })
})
