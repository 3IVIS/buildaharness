import { describe, it, expect, vi, afterEach } from 'vitest'
import { createExecutionContext, type ExecutionContext } from '../context'
import { ToolRefusedError } from '../errors'
import { callTool } from '../executors/call-tool'
import type { ILLMClient } from '../llm-client'
import type { ToolPolicy } from '../policy'

const context = (toolPolicy?: ToolPolicy): ExecutionContext => createExecutionContext({ llmClient: {} as ILLMClient, toolPolicy })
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
