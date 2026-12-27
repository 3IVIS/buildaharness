import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** Presses that land while the screen is busy with something else must not start a second piece of work. */
function fakeAssistant(turn: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) {
  return {
    turn,
    getTranscript: vi.fn(async () => []),
    getPlanState: vi.fn(async () => null),
    clearSession: vi.fn(async () => {}),
    undoLastTurn: vi.fn(async () => ({ undone: false })),
    getSpendState: vi.fn(async () => ({ cumulativeCostUsd: 0, cumulativeCalls: 0, cumulativeInputTokens: 0, cumulativeOutputTokens: 0 })),
    getLastMemoryInjection: vi.fn(() => undefined),
    ...extra,
  }
}

describe('App — presses during other work', { timeout: 30_000 }, () => {
  beforeEach(() => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
  })
  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  async function setup(assistant: ReturnType<typeof fakeAssistant>) {
    vi.resetModules()
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create: vi.fn(async () => assistant) } }
    })
    const { App } = await import('./App')
    const user = userEvent.setup()
    render(<App />)
    const input = screen.getByPlaceholderText('Message Aielia…') as HTMLTextAreaElement
    return { user, input }
  }

  it('Approve on an older card does nothing while another turn runs', async () => {
    const turn = vi.fn()
      .mockResolvedValueOnce({ status: 'needs_approval', reply: null, reason: 'Write a file', riskLevel: 'HIGH', pendingActionId: 'a1', pendingActionKind: 'write' })
      .mockImplementation(() => new Promise(() => {}))
    const { user, input } = await setup(fakeAssistant(turn))
    await user.type(input, 'write the file{Enter}')
    const approve = await screen.findByRole('button', { name: 'Approve' })
    await user.type(input, 'something else{Enter}')
    await screen.findByRole('button', { name: 'Stop' })
    fireEvent.click(approve)
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(turn).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Approved.')).toBeNull()
    expect(screen.queryByText('Denied.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })

  it('Regenerate pressed twice takes back one exchange, not two', async () => {
    const turn = vi.fn().mockResolvedValue({ status: 'ok', reply: 'the answer' })
    let done: (v: { undone: boolean }) => void = () => {}
    const replaceLatestExchange = vi.fn(() => new Promise<{ undone: boolean }>((resolve) => { done = resolve }))
    const { user, input } = await setup(fakeAssistant(turn, { replaceLatestExchange }))
    await user.type(input, 'hello{Enter}')
    const again = await screen.findByRole('button', { name: /regenerate|another/i })
    fireEvent.click(again)
    fireEvent.click(again)
    expect(replaceLatestExchange).toHaveBeenCalledTimes(1)
    done({ undone: true })
    await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(2))
  })

  it('Enter that only confirms an input-method choice does not send', async () => {
    const turn = vi.fn().mockImplementation(() => new Promise(() => {}))
    const { user, input } = await setup(fakeAssistant(turn))
    await user.type(input, 'にほん')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(turn).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    await vi.waitFor(() => expect(turn).toHaveBeenCalledTimes(1))
  })

  it('messages left over after a turn are sent one at a time, in order, also when more arrive meanwhile', async () => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy', goalGraphMode: 'enabled' }))
    const finish: (() => void)[] = []
    const turn = vi.fn().mockImplementation(() => new Promise((resolve) => { finish.push(() => resolve({ status: 'ok', reply: 'done' })) }))
    const { user, input } = await setup(fakeAssistant(turn))
    const said = (): unknown[] => turn.mock.calls.map((c) => c[0])
    await user.type(input, 'first{Enter}')
    await screen.findByRole('button', { name: 'Stop' })
    await user.type(input, 'second{Enter}')
    await user.type(input, 'third{Enter}')
    finish[0]!()
    await vi.waitFor(() => expect(said()).toEqual(['first', 'second']))
    await user.type(input, 'fourth{Enter}')
    finish[1]!()
    await vi.waitFor(() => expect(said()).toEqual(['first', 'second', 'third']))
    await new Promise((r) => setTimeout(r, 50))
    expect(said()).toEqual(['first', 'second', 'third'])
    finish[2]!()
    await vi.waitFor(() => expect(said()).toEqual(['first', 'second', 'third', 'fourth']))
  })
})
