import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { configure, render, screen, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// A reload must not lose a message whose reply was cut off, nor one still queued; a queued one says so and can be taken back.
function fakeAssistant() {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  const turn = vi.fn(async (message: string) => {
    await gate
    return { status: 'ok', reply: `echo: ${message}`, riskLevel: 'LOW' }
  })
  const assistant = {
    turn,
    getTranscript: vi.fn(async () => []),
    getPlanState: vi.fn(async () => null),
    getSpendState: vi.fn(async () => ({ cumulativeCostUsd: 0, cumulativeCalls: 0, cumulativeInputTokens: 0, cumulativeOutputTokens: 0 })),
    getLastMemoryInjection: vi.fn(() => undefined),
    listConversations: vi.fn(async () => []),
    noteConversation: vi.fn(async () => {}),
  }
  return { assistant, release: () => release() }
}

async function open(fake: ReturnType<typeof fakeAssistant>) {
  vi.resetModules()
  vi.doMock('@buildaharness/aielia', async () => {
    const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
    return { ...actual, PersonalAssistant: { create: vi.fn(async () => fake.assistant) } }
  })
  const { App } = await import('./App')
  render(<App />)
  return userEvent.setup()
}

/** The page goes: its screen is taken down and the browser lets go of its locks. */
function closePage(): void {
  cleanup()
  const held = new Set<string>()
  const locks = (navigator as unknown as { locks: { request(name: string, options: unknown, callback: (lock: unknown) => unknown): Promise<unknown> } }).locks
  vi.spyOn(locks, 'request').mockImplementation(async (name, _options, callback) => {
    if (held.has(name)) return callback(null)
    held.add(name)
    try { return await callback({ name }) } finally { held.delete(name) }
  })
}

configure({ asyncUtilTimeout: 5000 })

describe('App — messages with no reply yet', { timeout: 30_000 }, () => {
  beforeEach(() => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
  })
  afterEach(() => {
    cleanup()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('shows a cut-off message as unanswered and sends it again', async () => {
    const running = fakeAssistant()
    let user = await open(running)
    await waitFor(() => expect(running.assistant.getTranscript).toHaveBeenCalled())
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'book the train')
    await waitFor(() => expect(running.assistant.getTranscript).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: 'Send' }))

    // The page is loaded again while the reply is still running.
    closePage()
    const fake = fakeAssistant()
    user = await open(fake)
    expect(await screen.findByText(/Not answered/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send again' }))
    fake.release()
    await screen.findByText('echo: book the train')
    expect(screen.queryByText(/Not answered/)).not.toBeInTheDocument()
    expect(screen.getAllByText('book the train')).toHaveLength(1)
  })

  it('labels a queued message, keeps it over a reload, and lets it be removed', async () => {
    const running = fakeAssistant()
    let user = await open(running)
    await waitFor(() => expect(running.assistant.getTranscript).toHaveBeenCalled())
    const input = screen.getByPlaceholderText('Message Aielia…')
    for (const message of ['first', 'second', 'third']) {
      await user.type(input, message)
      await user.click(screen.getByRole('button', { name: 'Send' }))
    }
    expect(screen.getAllByText('Queued: not sent yet')).toHaveLength(2)
    await user.click(screen.getAllByRole('button', { name: 'Remove queued message' })[0]!)
    expect(screen.queryByText('second')).not.toBeInTheDocument()

    // The page is loaded again while the first reply is still running.
    closePage()
    user = await open(fakeAssistant())
    await waitFor(() => expect(screen.getAllByText(/Not answered/)).toHaveLength(2))
    expect(screen.getByText('third')).toBeInTheDocument()
    expect(screen.queryByText('second')).not.toBeInTheDocument()
    expect(running.assistant.turn).toHaveBeenCalledTimes(1)
  })

  const send = async (user: ReturnType<typeof userEvent.setup>, message: string) => {
    await user.type(screen.getByPlaceholderText('Message Aielia…'), message)
    await user.click(screen.getByRole('button', { name: 'Send' }))
  }
  const started = async (fake: ReturnType<typeof fakeAssistant>) => {
    const user = await open(fake)
    await waitFor(() => expect(fake.assistant.getTranscript).toHaveBeenCalled())
    return user
  }
  const failing = () => {
    const fake = fakeAssistant()
    fake.assistant.turn.mockImplementation(async () => { throw new Error('500 internal server error') })
    return fake
  }

  it('keeps a cut-off message after something else was sent and the page loaded again', async () => {
    let user = await started(fakeAssistant())
    await send(user, 'book the train')
    closePage()
    const fake = fakeAssistant()
    user = await started(fake)
    await screen.findByText(/Not answered/)
    fake.release()
    await send(user, 'what time is it')
    await screen.findByText('echo: what time is it')
    closePage()
    await started(fakeAssistant())
    await screen.findByText(/Not answered/)
    expect(screen.getByText('book the train')).toBeInTheDocument()
  })

  it('takes back only the queued message on Undo, not the cut-off one', async () => {
    let user = await started(fakeAssistant())
    await send(user, 'first')
    await send(user, 'second')
    closePage()
    user = await started(fakeAssistant())
    await waitFor(() => expect(screen.getAllByText(/Not answered/)).toHaveLength(2))
    await user.click(screen.getByRole('button', { name: 'Undo last exchange' }))
    await waitFor(() => expect(screen.queryByText('second')).not.toBeInTheDocument())
    closePage()
    await started(fakeAssistant())
    await screen.findByText(/Not answered/)
    expect(screen.getByText('first')).toBeInTheDocument()
    expect(screen.queryByText('second')).not.toBeInTheDocument()
  })

  for (const [how, make] of [
    ['failed', failing],
    ['was stopped', () => { const fake = fakeAssistant(); fake.assistant.turn.mockImplementation(async () => ({ status: 'cancelled', reply: '', riskLevel: 'LOW' })); return fake }],
  ] as const) {
    it(`keeps a message whose turn ${how}, once, until a retry succeeds`, async () => {
      const first = make()
      let user = await started(first)
      await send(user, 'book the train')
      await waitFor(() => expect(first.assistant.noteConversation).toHaveBeenCalledWith(expect.anything(), 'book the train'))
      closePage()
      const fake = fakeAssistant()
      user = await started(fake)
      await screen.findByText(/Not answered/)
      fake.release()
      await user.click(screen.getByRole('button', { name: 'Send again' }))
      await screen.findByText('echo: book the train')
      expect(screen.getAllByText('book the train')).toHaveLength(1)
      closePage()
      await started(fakeAssistant())
      await new Promise((r) => setTimeout(r, 200))
      expect(screen.queryByText(/Not answered/)).not.toBeInTheDocument()
      expect(Object.keys(localStorage).filter((k) => k.includes('chat:running:'))).toEqual([])
    })
  }
})
