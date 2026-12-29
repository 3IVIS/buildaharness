import { describe, it, expect } from 'vitest'
import { createToolGateClient, type GateSocket } from './tool-gate-client'
import { answerClaudeToolGate } from './claude-cli-protocol'

const unreachable = () => createToolGateClient({
  port: () => 1,
  connect: (): GateSocket => { throw new Error('refused') },
  closedTools: ['web_search', 'fetch_url'],
})

describe('the tool gate for what leaves the machine', () => {
  it('denies a search or fetch when the parent cannot be asked, and still allows a local read', async () => {
    const gate = unreachable()
    expect((await gate.requestToolGate('web_search', {})).decision).toBe('deny')
    expect((await gate.requestToolGate('fetch_url', {})).decision).toBe('deny')
    expect((await gate.requestToolGate('read_file', {})).decision).toBe('allow')
  })

  it('denies a search or fetch when the parent check throws', async () => {
    const handlers = { onToolProposal: async () => { throw new Error('boom') } }
    const ask = async (tool: string) => (JSON.parse(await answerClaudeToolGate(JSON.stringify({ tool, input: {} }), handlers, () => {})) as { decision: string }).decision
    expect(await ask('web_search')).toBe('deny')
    expect(await ask('read_file')).toBe('allow')
  })
})
