// A request waiting for a yes comes back with its card after New chat and back, (a reload is checked in a real browser; jsdom keeps no storage).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createScriptedLLMClient } from '@buildaharness/aielia'
import { App } from './App'
import { setAssistantTestHooks } from './assistant-test-hooks'
import { createInMemoryFsBackend } from './e2e/in-memory-fs-backend'

describe('App: a waiting approval of a reopened chat', () => {
  const backend = createInMemoryFsBackend({})
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
    setAssistantTestHooks({
      makeLlmClient: () => createScriptedLLMClient({ responses: [{ content: '', toolCalls: [{ id: 't1', name: 'write_file', input: { path: 'a.md', content: 'proposed words' } }] }, 'Written.'], streamChunks: ['Written.'] }),
      makeFsBackend: () => backend,
    })
  })
  afterEach(() => {
    cleanup()
    setAssistantTestHooks(null)
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('shows the card again after New chat and back, and approving it writes what it showed', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(await screen.findByPlaceholderText('Message Aielia…'), 'Write a.md')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(async () => {
      const retry = screen.queryByRole('button', { name: /retry/i })
      if (retry) await user.click(retry)
      expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    }, { timeout: 10000 })
    await user.click(screen.getAllByRole('button', { name: 'New chat' })[0]!)
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Chats' }))
    await user.click(await screen.findByRole('button', { name: /^Write a\.md/ }))
    const approve = await screen.findByRole('button', { name: 'Approve' }, { timeout: 10000 })
    expect(screen.getByText(/proposed words/)).toBeInTheDocument()
    expect(await backend.readTextFile('/workspace/a.md')).toBeUndefined()
    await user.click(approve)
    await waitFor(async () => expect(await backend.readTextFile('/workspace/a.md')).toBe('proposed words'), { timeout: 10000 })
  }, 30000)

  it('keeps the message of a request that had nothing staged, says it was dropped, and does not run it', async () => {
    const user = userEvent.setup()
    setAssistantTestHooks({
      makeLlmClient: () => createScriptedLLMClient({ classify: () => ({ riskLevel: 'HIGH', requiresApproval: true }), responses: ['Deleted.'], streamChunks: ['Deleted.'] }),
    })
    render(<App />)
    await user.type(await screen.findByPlaceholderText('Message Aielia…'), 'delete everything')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByRole('button', { name: 'Approve' }, { timeout: 10000 })
    await user.click(screen.getAllByRole('button', { name: 'New chat' })[0]!)
    await user.click(screen.getByRole('button', { name: 'Chats' }))
    await user.click(await screen.findByRole('button', { name: /^delete everything/ }))
    await screen.findByText(/It has been dropped and nothing was done/, {}, { timeout: 10000 })
    expect(screen.getAllByText('delete everything').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByText('Deleted.')).toBeNull()
  }, 30000)
})
