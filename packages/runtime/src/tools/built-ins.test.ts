import { describe, it, expect, vi, afterEach } from 'vitest'
import { createExecutionContext, ToolRegistry, type ExecutionContext } from '../context'
import { createFetchTool } from './built-ins'
import { ToolRefusedError } from '../errors'
import { callTool } from '../executors/call-tool'
import type { ILLMClient } from '../llm-client'
import type { ToolPolicy } from '../policy'

// The built-in tool with its transport and name lookup replaced, so these tests stay off the network.
const context = (toolPolicy?: ToolPolicy): ExecutionContext => {
  const toolRegistry = new ToolRegistry()
  toolRegistry.register('fetch', createFetchTool({ fetchImpl: (...args) => fetch(...args), resolve: async () => ['93.184.216.34'] }))
  return createExecutionContext({ llmClient: {} as ILLMClient, toolPolicy, toolRegistry })
}
const call = (args: Record<string, unknown>, policy?: ToolPolicy) => callTool(context(policy), 'n', 'fetch', { url: 'https://example.test/', ...args })

describe('built-in fetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  const stub = () => {
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it.each([{}, { method: 'get' }, { method: 'HEAD' }, { method: 'OPTIONS' }])('reads without asking: %o', async (args) => {
    const fetchMock = stub()
    await call(args)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it.each([
    { method: 'POST' },
    { method: 'put' },
    { method: 'PATCH' },
    { method: 'DELETE' },
    { method: 'PROPFIND' },
    { headers: { 'X-HTTP-Method-Override': 'DELETE' } },
  ])('does nothing else unless a person approves: %o', async (args) => {
    const fetchMock = stub()
    await expect(call(args)).rejects.toBeInstanceOf(ToolRefusedError)
    await expect(call(args, { approve: async () => false })).rejects.toBeInstanceOf(ToolRefusedError)
    expect(fetchMock).not.toHaveBeenCalled()
    await call(args, { approve: async () => true })
    expect(fetchMock).toHaveBeenCalledOnce()
  })
})
