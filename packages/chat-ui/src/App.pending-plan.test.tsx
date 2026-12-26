// A plan waiting for approval comes back with its card after a reload, and after New chat and back.
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createScriptedLLMClient } from '@buildaharness/aielia'
import { App } from './App'
import { setAssistantTestHooks } from './assistant-test-hooks'

const steps = [{ id: 'a', description: 'Research venues', depends_on: [], riskLevel: 'LOW' as const }, { id: 'b', description: 'Draft the invitation', depends_on: ['a'], riskLevel: 'LOW' as const }]
const draft = JSON.stringify({ reply: 'Here is the plan.', success_criteria: 'Invited.', rationale: 'Sequenced.', ready_for_approval: true, tasks: steps.map((t) => ({ id: t.id, description: t.description, depends_on: t.depends_on, risk_level: t.riskLevel })) })

describe('App: a plan waiting for approval', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy', planMode: 'gated' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
    setAssistantTestHooks({
      makeLlmClient: () => createScriptedLLMClient({ classify: () => ({ needsMultiStepPlan: true, decomposedTasks: steps }), responses: [draft, '{"findings":[]}', 'ok a', 'ok b'], streamChunks: ['ok'] }),
    })
  })
  afterEach(() => {
    cleanup()
    setAssistantTestHooks(null)
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it.each(['reload', 'New chat and back'])('has its card again after %s, and the card decides it', async (how) => {
    const user = userEvent.setup()
    const first = render(<App />)
    const message = `organise the offsite (${how})`
    await user.type(await screen.findByPlaceholderText('Message Aielia…'), message)
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByRole('button', { name: 'Approve' }, { timeout: 10000 })
    if (how === 'reload') {
      first.unmount()
      render(<App />)
    } else {
      await user.click(screen.getAllByRole('button', { name: 'New chat' })[0]!)
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Chats' }))
      await user.click(await screen.findByRole('button', { name: new RegExp(`^organise the offsite \\(${how}`) }))
    }
    const approve = await screen.findByRole('button', { name: 'Approve' }, { timeout: 10000 })
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1)
    await user.click(approve)
    await waitFor(() => expect(screen.queryByText(/see the approval card above/)).toBeNull(), { timeout: 10000 })
  }, 30000)
})
