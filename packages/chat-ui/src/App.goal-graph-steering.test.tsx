import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { configure, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * Phase 3 of plans/hierarchical_goal_tree_and_steering_plan.html (R1, mid-task steering) —
 * `goalGraphModeEnabled` in App.tsx is derived from `config.goalGraphMode`, resolved (as of Phase
 * 8) through the same `envOverridesFromImportMetaEnv`/`resolveConfig` chain as
 * oneLoopMode/askMode/planMode: `import.meta.env.VITE_ASSISTANT_GOAL_GRAPH` is read once into a
 * module-level `envOverrides` constant when App.tsx is first evaluated. Testing the "enabled"
 * branch therefore still needs the env var stubbed *before* App.tsx is first evaluated —
 * `vi.stubEnv` + `vi.resetModules()` + a fresh dynamic `import('./App')` per test, rather than
 * App.test.tsx's plain top-level `import { App } from './App'`.
 */

interface FakeTranscriptEntry {
  role: 'user' | 'assistant'
  content: string
}

/** A turn implementation that blocks on `gate` until the test calls `release()` — lets a test observe UI state while a turn is still in flight, mirroring cli.test.ts's DeferredReplyLLMClient. */
function createDeferredAssistant() {
  let transcript: FakeTranscriptEntry[] = []
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    release: () => release?.(),
    assistant: {
      turn: vi.fn(async (message: string) => {
        transcript.push({ role: 'user', content: message })
        await gate
        const reply = `echo: ${message}`
        transcript.push({ role: 'assistant', content: reply })
        return { status: 'ok', reply, riskLevel: 'LOW', usage: { inputTokens: 10, outputTokens: 5 } }
      }),
      getTranscript: vi.fn(async () => transcript),
      getPlanState: vi.fn(async () => null),
      clearSession: vi.fn(async () => {
        transcript = []
      }),
      undoLastTurn: vi.fn(async () => ({ undone: false })),
      getSpendState: vi.fn(async () => ({ cumulativeCostUsd: 0, cumulativeCalls: 0, cumulativeInputTokens: 0, cumulativeOutputTokens: 0 })),
      getMemorySummary: vi.fn(async () => ({
        facts: [],
        reminders: [],
        pending: [],
        experience: { strategyWeights: {}, decompositions: [], recoverySequences: [] },
      })),
      getLastMemoryInjection: vi.fn(() => undefined),
          getMemoryStatus: vi.fn(async () => ({ mode: 'staged', off: false, budgetedRender: false, budgetChars: 4000, storeChars: 0, liveFacts: 0, pending: 0, flaggedPending: 0, retired: 0, auditEnabled: false, auditEntries: 0 })),
          searchTranscript: vi.fn(async () => []),
    },
  }
}

// Each case imports the whole app afresh, which on a loaded machine takes longer than the default waits.
configure({ asyncUtilTimeout: 5000 })

describe('App — mid-task steering composer (Phase 3, hierarchical_goal_tree_and_steering_plan.html)', { timeout: 30_000 }, () => {
  beforeEach(() => {
    // Already-configured user: skips the first-launch SetupWizard (covered in its own tests below).
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('goalGraphMode enabled: composer and Send stay enabled while a turn is running, and a submitted message is accepted (not blocked) rather than dropped', async () => {
    vi.stubEnv('VITE_ASSISTANT_GOAL_GRAPH', 'enabled')
    vi.resetModules()

    const deferred = createDeferredAssistant()
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create: vi.fn(async () => deferred.assistant) } }
    })

    const { App } = await import('./App')
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    // The turn is now in flight (blocked on deferred.gate) — busy is true. The composer clears
    // its own text on submit, so Send is correctly disabled right now for the ordinary
    // empty-input reason, not because of busy — typing again below is what actually proves busy
    // no longer disables it.
    await waitFor(() => expect(screen.getByText('first message')).toBeInTheDocument())
    expect(input).not.toBeDisabled()

    // Submitting a second message while busy must be accepted into the steering channel, not
    // silently dropped or blocked — it renders immediately as a user entry.
    await user.type(input, 'second message')
    expect(screen.getByRole('button', { name: 'Send' })).not.toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(screen.getByText('second message')).toBeInTheDocument()
    // Only the first turn's echo exists so far — the second is queued, not yet run.
    expect(screen.queryByText('echo: second message')).not.toBeInTheDocument()

    deferred.release()
    // First turn's reply lands, then the queued second message is drained as a follow-up turn.
    await waitFor(() => expect(screen.getByText('echo: first message')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('echo: second message')).toBeInTheDocument())
  })

  it('a message sent as the turn ends, before the screen has redrawn, is still sent', async () => {
    vi.stubEnv('VITE_ASSISTANT_GOAL_GRAPH', 'enabled')
    vi.resetModules()

    const deferred = createDeferredAssistant()
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create: vi.fn(async () => deferred.assistant) } }
    })

    const { App } = await import('./App')
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('first message')).toBeInTheDocument())
    await user.type(input, 'second message')

    // The turn finishes and Send is pressed in the same instant: right after the turn has emptied the queue, before any redraw.
    const send = screen.getByRole('button', { name: 'Send' })
    const { LiveSteeringChannel } = await import('@buildaharness/aielia')
    const poll = LiveSteeringChannel.prototype.poll
    let pressed = false
    vi.spyOn(LiveSteeringChannel.prototype, 'poll').mockImplementation(function (this: InstanceType<typeof LiveSteeringChannel>) {
      const waiting = poll.call(this)
      if (!pressed) {
        pressed = true
        send.click()
      }
      return waiting
    })
    deferred.release()
    await waitFor(() => expect(pressed).toBe(true))

    await waitFor(() => expect(screen.getByText('echo: second message')).toBeInTheDocument())
    expect(screen.queryByText('Queued: not sent yet')).not.toBeInTheDocument()
  })

  it('a message sent mid-turn appears below the reply of the turn it was sent during, not above it', async () => {
    vi.stubEnv('VITE_ASSISTANT_GOAL_GRAPH', 'enabled')
    vi.resetModules()

    const deferred = createDeferredAssistant()
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create: vi.fn(async () => deferred.assistant) } }
    })

    const { App } = await import('./App')
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('first message')).toBeInTheDocument())
    await user.type(input, 'second message')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    deferred.release()
    const reply = await screen.findByText('echo: first message')
    const second = await screen.findByText('second message')
    expect(reply.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('goalGraphMode unset (the default is now enabled): composer and Send stay enabled while a turn is running', async () => {
    vi.resetModules()

    const deferred = createDeferredAssistant()
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create: vi.fn(async () => deferred.assistant) } }
    })

    const { App } = await import('./App')
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(screen.getByText('first message')).toBeInTheDocument())
    expect(input).not.toBeDisabled()

    deferred.release()
    await waitFor(() => expect(screen.getByText('echo: first message')).toBeInTheDocument())
  })

  it('goalGraphMode explicitly disabled: composer and Send stay disabled while a turn is running, byte-identical to before the mechanism existed (INV-43)', async () => {
    vi.stubEnv('VITE_ASSISTANT_GOAL_GRAPH', 'disabled')
    vi.resetModules()

    const deferred = createDeferredAssistant()
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create: vi.fn(async () => deferred.assistant) } }
    })

    const { App } = await import('./App')
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(screen.getByText('first message')).toBeInTheDocument())
    expect(input).toBeDisabled()
    // The disabled Send is replaced by Stop while the turn runs (phase 5); nothing can be sent.
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()

    deferred.release()
    await waitFor(() => expect(screen.getByText('echo: first message')).toBeInTheDocument())
  })
})
