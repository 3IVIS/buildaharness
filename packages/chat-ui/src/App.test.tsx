import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LLMClient, AnthropicLLMClient, OpenAICompatibleLLMClient, FlowExecutionError } from '@buildaharness/runtime'
import { PersonalAssistant } from '@buildaharness/aielia'
import { App } from './App'

/** A transcript entry shape close enough to ChatMessage for these tests' purposes. */
interface FakeTranscriptEntry {
  role: 'user' | 'assistant'
  content: string
}

const { recordDeclinedRequest } = vi.hoisted(() => ({ recordDeclinedRequest: vi.fn(async (_sessionId: string, _message: string, _reason: string) => {}) }))

vi.mock('@buildaharness/aielia', async () => {
  const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
  return {
    ...actual,
    PersonalAssistant: {
      create: vi.fn(async () => {
        // One transcript per chat, as the real one keeps them.
        const transcripts = new Map<string, FakeTranscriptEntry[]>()
        const titles = new Map<string, string>()
        let sessionId = ''
        let transcript: FakeTranscriptEntry[] = []
        const use = (id: string): FakeTranscriptEntry[] => {
          if (id !== sessionId) {
            if (sessionId) transcripts.set(sessionId, transcript)
            sessionId = id
            transcript = transcripts.get(id) ?? []
          }
          return transcript
        }
        return {
          listConversations: vi.fn(async () => [...titles].map(([id, title]) => ({ id, title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }))),
          noteConversation: vi.fn(async (id: string) => {
            const first = use(id).find((m) => m.role === 'user')
            if (first && !titles.has(id)) titles.set(id, first.content)
          }),
          adoptConversation: vi.fn(async () => {}),
          renameConversation: vi.fn(async (id: string, title: string) => { titles.set(id, title) }),
          deleteConversation: vi.fn(async (id: string) => { titles.delete(id); transcripts.delete(id) }),
          endSession: vi.fn(async () => {}),
          turn: vi.fn(async (
            message: string,
            options?: {
              sessionId?: string
              approved?: boolean
              pendingActionId?: string
              pendingClarificationId?: string
              clarificationAnswer?: { answers: { questionId: string; kind: string; selectedLabels?: string[] }[] }
            },
          ) => {
            if (options?.sessionId) use(options.sessionId)
            // Q5 (the internal plan): a needs_clarification pause,
            // resolved by pendingClarificationId + clarificationAnswer exactly like the staged
            // write/shell/batch pause above is resolved by pendingActionId — never re-derived.
            if (message.includes('needs clarification')) {
              if (options?.pendingClarificationId === 'pending-ask-1' && options.clarificationAnswer) {
                transcript.push({ role: 'user', content: message })
                const picked = options.clarificationAnswer.answers[0]?.selectedLabels?.join(', ') ?? ''
                const reply = `Building it in ${picked}.`
                transcript.push({ role: 'assistant', content: reply })
                return { status: 'ok', reply }
              }
              transcript.push({ role: 'user', content: message })
              return {
                status: 'needs_clarification',
                reply: null,
                riskLevel: 'MEDIUM',
                pendingClarificationId: 'pending-ask-1',
                questions: [
                  {
                    id: 'lang',
                    question: 'Which language should the new service use?',
                    options: [{ label: 'TypeScript', recommended: true }, { label: 'Python' }],
                  },
                ],
              }
            }
            // Mirrors a real staged write_file/run_shell_command/batch-research pause
            // (assistant.ts's pendingActionId gate, not the message-level risk gate below):
            // only resolves — either applying or discarding — once the caller resumes with the
            // exact pendingActionId this stage handed back, exactly like resolvePendingAction
            // requires. A caller that resends the bare message (as chat-ui's approval UI used to,
            // pre-T8) gets staged again instead of ever resolving — this is what makes the T8
            // regression tests below fail against the pre-fix code and pass against the fix.
            if (message.includes('staged action')) {
              if (options?.pendingActionId === 'pending-staged-1') {
                transcript.push({ role: 'user', content: message })
                const reply = options.approved ? 'Wrote "file.txt".' : 'Cancelled — nothing was written or run.'
                transcript.push({ role: 'assistant', content: reply })
                return { status: 'ok', reply }
              }
              transcript.push({ role: 'user', content: message })
              return {
                status: 'needs_approval',
                reply: null,
                reason: 'Proposes writing to "file.txt"',
                riskLevel: 'HIGH',
                pendingActionId: 'pending-staged-1',
                pendingActionKind: 'batch',
              }
            }
            if (message.includes('planned actions') && !options?.approved) {
              transcript.push({ role: 'user', content: message })
              return { status: 'needs_approval', reply: null, reason: 'two reminders', riskLevel: 'MEDIUM', plannedActions: [{ kind: 'reminder', text: 'Water the ferns on Monday at 9:00' }] }
            }
            if (message.includes('approval') && !options?.approved) {
              transcript.push({ role: 'user', content: message })
              return { status: 'needs_approval', reply: null, reason: 'looks risky', riskLevel: 'HIGH' }
            }
            transcript.push({ role: 'user', content: message })
            const reply = `echo: ${message}`
            transcript.push({ role: 'assistant', content: reply })
            return { status: 'ok', reply, riskLevel: 'LOW', usage: { inputTokens: 10, outputTokens: 5 } }
          }),
          getTranscript: vi.fn(async (id?: string) => (id ? use(id) : transcript)),
          getPlanState: vi.fn(async () => null),
          clearSession: vi.fn(async () => { transcript = [] }),
          recordDeclinedRequest: vi.fn(async (sessionId: string, message: string, reason: string) => {
            await recordDeclinedRequest(sessionId, message, reason)
            // The fake already holds the pending user message; the real one appends the pair here.
            transcript.push({ role: 'assistant', content: `(Declined — ${reason} No action was taken.)` })
          }),
          replaceLatestExchange: vi.fn(async function (this: { undoLastTurn: (id: string) => Promise<{ undone: boolean }> }, id: string) { return this.undoLastTurn(id) }),
          undoLastTurn: vi.fn(async () => {
            if (transcript.length === 0) return { undone: false }
            const dropCount = transcript[transcript.length - 1].role === 'assistant' ? 2 : 1
            transcript = transcript.slice(0, transcript.length - dropCount)
            return { undone: true }
          }),
          getSpendState: vi.fn(async () => ({ cumulativeCostUsd: 0, cumulativeCalls: 0, cumulativeInputTokens: 0, cumulativeOutputTokens: 0 })),
          getMemorySummary: vi.fn(async () => ({
            facts: [],
            reminders: [],
            pending: [],
            experience: { strategyWeights: {}, decompositions: [], recoverySequences: [] },
          })),
          getLastMemoryInjection: vi.fn(() => undefined),
          getMemoryStatus: vi.fn(async () => ({ mode: 'staged', off: false, budgetedRender: false, budgetChars: 4000, storeChars: 0, liveFacts: 0, pending: 0, flaggedPending: 0, retired: 0, auditEnabled: false, auditEntries: 0 })),
          searchTranscript: vi.fn(async (query: string) =>
            query === 'nomatch'
              ? []
              : [{ sessionId: 'session-aaaaaaaa-1111', role: 'user' as const, content: `a past message about ${query}`, at: '2026-07-01T10:00:00.000Z', score: 1 }],
          ),
        }
      }),
    },
  }
})

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    // Already-configured user: skips the first-launch SetupWizard (covered in its own tests below).
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    // Opening Settings now runs a health check (checkProxyHealth) that hits a real
    // network URL — stub fetch so tests never depend on (or wait on) an actual network call.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('sends a message and renders the assistant reply', async () => {
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'hello there')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(screen.getByText('hello there', { selector: '.bubble__content' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('echo: hello there')).toBeInTheDocument())
  })

  it('pressing Enter submits the message', async () => {
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'hello there{Enter}')

    expect(screen.getByText('hello there', { selector: '.bubble__content' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('echo: hello there')).toBeInTheDocument())
    expect(input).toHaveValue('')
  })

  it('pressing Shift+Enter inserts a newline instead of submitting', async () => {
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'line one{Shift>}{Enter}{/Shift}line two')

    // Not sent yet — Shift+Enter must not trigger a submit.
    expect(screen.queryByText('echo: line one')).not.toBeInTheDocument()
    expect(input).toHaveValue('line one\nline two')

    await user.click(screen.getByRole('button', { name: 'Send' }))
    // The bubble renders content as markdown (ChatMessageBubble), which collapses a single
    // soft line break to a space — assert on the rendered text, not the raw '\n'-joined value
    // already verified above.
    await waitFor(() => expect(screen.getByText('echo: line one line two')).toBeInTheDocument())
  })

  it('renders an approval card for needs_approval and resolves it on approve', async () => {
    const user = userEvent.setup()
    render(<App />)

    const input = screen.getByPlaceholderText('Message Aielia…')
    await user.type(input, 'needs approval please')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(screen.getByText('looks risky')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(screen.getByText('Approved.')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('echo: needs approval please')).toBeInTheDocument())
  })

  it('lists what is intended on a message-level approval, and records it with a decline', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'planned actions please{Enter}')
    await waitFor(() => expect(screen.getByRole('list', { name: 'Planned actions' })).toHaveTextContent('Water the ferns on Monday at 9:00'))
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(recordDeclinedRequest).toHaveBeenCalled())
    expect(recordDeclinedRequest.mock.calls[0]!.at(-1)).toContain('1. Water the ferns on Monday at 9:00')
  })

  describe('approval flow — pendingActionId threading for staged actions (T8)', () => {
    it('Undo after a declined message-level approval removes that exchange, not the one before it', async () => {
      const user = userEvent.setup()
      render(<App />)

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'first message{Enter}')
      await waitFor(() => expect(screen.getByText('echo: first message')).toBeInTheDocument())
      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'needs approval please{Enter}')
      await waitFor(() => expect(screen.getByText('looks risky')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Deny' }))
      await waitFor(() => expect(recordDeclinedRequest).toHaveBeenCalled())
      await user.click(screen.getByRole('button', { name: /Undo/ }))

      await waitFor(() => expect(screen.queryByText('needs approval please')).not.toBeInTheDocument())
      expect(screen.getByText('echo: first message')).toBeInTheDocument()
    })

    it('Deny on a message-level approval records the declined request, as the CLI does', async () => {
      const user = userEvent.setup()
      render(<App />)

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'needs approval please')
      await user.click(screen.getByRole('button', { name: 'Send' }))
      await waitFor(() => expect(screen.getByText('looks risky')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Deny' }))

      await waitFor(() => expect(recordDeclinedRequest).toHaveBeenCalledWith(expect.any(String), 'needs approval please', 'looks risky'))
      expect(recordDeclinedRequest).toHaveBeenCalledTimes(1)
    })

    it('Approve on a staged write/shell/batch action resumes with pendingActionId and actually applies it', async () => {
      const user = userEvent.setup()
      render(<App />)

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'run this staged action')
      await user.click(screen.getByRole('button', { name: 'Send' }))

      // pendingActionKind: 'batch' on this pause — the card must label it accordingly, not
      // fall back to the generic riskLevel label (see ApprovalCard's kindLabel precedence).
      await waitFor(() => expect(screen.getByText('Needs approval — batch research')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Approve' }))

      // Without threading pendingActionId back into turn(), the mock (mirroring the real
      // resolvePendingAction gate) re-stages instead of resolving — this would still show
      // "Needs approval — batch research", never "Wrote...". This assertion is what the pre-fix
      // code fails.
      await waitFor(() => expect(screen.getByText('Wrote "file.txt".')).toBeInTheDocument())
    })

    it('Deny on a staged action resumes with pendingActionId to actually discard it, not just flip local UI state', async () => {
      const user = userEvent.setup()
      render(<App />)

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'run this staged action')
      await user.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => expect(screen.getByText('Needs approval — batch research')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: 'Deny' }))

      await waitFor(() => expect(screen.getByText('Denied.')).toBeInTheDocument())
      // The pre-fix handleDeny never called turn() at all for this gate, so the staged action was
      // simply abandoned — no "Cancelled..." reply was ever produced. Getting this message back
      // proves a real turn({approved: false, pendingActionId}) round trip happened.
      await waitFor(() => expect(screen.getByText('Cancelled — nothing was written or run.')).toBeInTheDocument())
    })
  })

  describe('needs_clarification flow (Q5 — AskQuestionCard)', () => {
    it('renders the real interactive card (not the plain escalation banner) and resolves it on submit', async () => {
      const user = userEvent.setup()
      render(<App />)

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'needs clarification please')
      await user.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => expect(screen.getByTestId('ask-question-card')).toBeInTheDocument())
      // The pre-existing plain-text escalation path must NOT have fired for this result.
      expect(screen.queryByText('Halted — needs your input')).not.toBeInTheDocument()

      await user.click(screen.getByRole('radio', { name: /TypeScript/ }))
      await user.click(screen.getByRole('button', { name: 'Submit' }))

      // Resolves via turn(pendingMessage, { pendingClarificationId, clarificationAnswer }) —
      // the mock only replies "Building it in..." once that exact round trip happens.
      await waitFor(() => expect(screen.getByText('Building it in TypeScript.')).toBeInTheDocument())
      expect(screen.getByText('Answered')).toBeInTheDocument()
      expect(screen.queryByTestId('ask-question-card')).not.toBeInTheDocument()
    })
  })

  describe('needs_clarification flow (Q5 — AskQuestionCard)', () => {
    it('renders AskQuestionCard for a needs_clarification pause and resolves it on submit', async () => {
      const user = userEvent.setup()
      render(<App />)

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'needs clarification please')
      await user.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => expect(screen.getByTestId('ask-question-card')).toBeInTheDocument())
      // TypeScript is `recommended: true` — AskQuestionCard renders it first.
      await user.click(screen.getByRole('radio', { name: /TypeScript/ }))
      await user.click(screen.getByRole('button', { name: 'Submit' }))

      // Without threading pendingClarificationId/clarificationAnswer back into turn(), the mock
      // (mirroring the real AskClarificationService.resolvePendingClarification gate) has no
      // pending-ask-1 match and re-stages the same question instead of resolving.
      await waitFor(() => expect(screen.getByText('Answered')).toBeInTheDocument())
      await waitFor(() => expect(screen.getByText('Building it in TypeScript.')).toBeInTheDocument())
    })
  })

  it('opens Settings via the gear icon, saves a change, and returns to the chat view', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByText('Settings', { selector: '.settings__title' })).toBeInTheDocument()

    const proxyInput = screen.getByDisplayValue('http://localhost:8787')
    await user.clear(proxyInput)
    await user.type(proxyInput, 'http://saved-proxy:9')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByPlaceholderText('Message Aielia…')).toBeInTheDocument())
    expect(JSON.parse(localStorage.getItem('buildaharness.personal-assistant.config') ?? '{}')).toMatchObject({
      proxyUrl: 'http://saved-proxy:9',
    })
  })

  describe('hosted trial (VITE_ASSISTANT_REQUIRE_KEY)', () => {
    // These are about the chat behind the sample: a visitor who has put the setup off is there.
    beforeEach(() => sessionStorage.setItem('aielia.setupLater', '1'))
    afterEach(() => sessionStorage.clear())

    it('with no key, shows the bring-your-own-key notice and Send opens key setup instead of sending', async () => {
      vi.stubEnv('VITE_ASSISTANT_REQUIRE_KEY', 'true')
      const user = userEvent.setup()
      render(<App />)

      expect(await screen.findByText('Bring your own AI key to chat.')).toBeInTheDocument()
      const input = screen.getByPlaceholderText('Add your key…')
      await user.type(input, 'hello there')
      // One "Add your key" button is the notice's, the other replaces Send in the composer.
      const buttons = screen.getAllByRole('button', { name: 'Add your key' })
      expect(buttons).toHaveLength(2)
      await user.click(buttons[buttons.length - 1])

      expect(await screen.findByText('Welcome to Aielia 👋')).toBeInTheDocument()
      expect(screen.queryByText('hello there', { selector: '.bubble__content' })).toBeNull()
      expect(screen.queryByText('echo: hello there')).toBeNull()
    })

    it('the notice button opens the same key setup', async () => {
      vi.stubEnv('VITE_ASSISTANT_REQUIRE_KEY', 'true')
      const user = userEvent.setup()
      render(<App />)

      await user.click((await screen.findAllByRole('button', { name: 'Add your key' }))[0])
      expect(await screen.findByText('Welcome to Aielia 👋')).toBeInTheDocument()
    })

    it('with a key saved, chat is normal and the notice is gone', async () => {
      vi.stubEnv('VITE_ASSISTANT_REQUIRE_KEY', 'true')
      localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'anthropic', apiKey: 'sk-ant-test' }))
      const user = userEvent.setup()
      render(<App />)

      const input = await screen.findByPlaceholderText('Message Aielia…')
      expect(screen.queryByText('Bring your own AI key to chat.')).toBeNull()
      await user.type(input, 'hello there{Enter}')
      await waitFor(() => expect(screen.getByText('echo: hello there')).toBeInTheDocument())
    })

    it('builds without the flag are unchanged: no notice and a normal Send button', async () => {
      render(<App />)
      expect(await screen.findByPlaceholderText('Message Aielia…')).toBeInTheDocument()
      expect(screen.queryByText('Bring your own AI key to chat.')).toBeNull()
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
    })
  })

  it('shows the first-launch setup wizard when nothing is configured, and saves the choice', async () => {
    localStorage.clear()
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByText('Welcome to Aielia 👋')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Message Aielia…')).toBeNull()
    await user.click(screen.getByRole('button', { name: /OpenRouter/ }))
    await user.click(screen.getByRole('button', { name: /Back/ }))
    await user.click(screen.getByRole('button', { name: 'Set up later' }))
    expect(await screen.findByPlaceholderText('Message Aielia…')).toBeInTheDocument()
  })

  it('skips the setup wizard when a backend is already persisted', async () => {
    render(<App />)
    expect(await screen.findByPlaceholderText('Message Aielia…')).toBeInTheDocument()
    expect(screen.queryByText('Welcome to Aielia 👋')).toBeNull()
  })

  it('Cancel from Settings returns to chat without persisting anything', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByPlaceholderText('Message Aielia…')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('buildaharness.personal-assistant.config') ?? '{}')).toEqual({ llmBackend: 'proxy' })
  })

  it('the browser build gives the assistant a reminder store that outlives the page, so reminders can be set with no other tool on', async () => {
    render(<App />)
    await screen.findByPlaceholderText('Message Aielia…')
    await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
    const options = vi.mocked(PersonalAssistant.create).mock.calls.at(-1)![0]
    expect(options.reminderStore).toBeDefined()
    expect(options.offerReminderTools).toBe(true)
  })

  it('a refused token says to check Settings, offers Connect a model and Retry, and puts the message back in the box', async () => {
    const user = userEvent.setup()
    render(<App />)
    const box = await screen.findByPlaceholderText('Message Aielia…')
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    vi.mocked(assistant.turn).mockRejectedValueOnce(new FlowExecutionError({ nodeId: 'llm-client', message: 'refused', cause: { status: 401 } }))
    await user.type(box, 'hello there{Enter}')
    await screen.findByText(/did not accept your access token. Check it in Settings/)
    expect(screen.getByRole('button', { name: 'Connect a model' })).toBeTruthy()
    expect((box as HTMLTextAreaElement).value).toBe('hello there')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('echo: hello there')
    expect((box as HTMLTextAreaElement).value).toBe('')
  })

  it('typing "/" lists the commands the app runs, and Enter puts the highlighted one in the box instead of sending it', async () => {
    const user = userEvent.setup()
    render(<App />)
    const box = (await screen.findByPlaceholderText('Message Aielia…')) as HTMLTextAreaElement
    await user.type(box, '/')
    const list = screen.getByRole('listbox', { name: 'Commands' })
    expect(list.textContent).toContain('/why')
    expect(list.textContent).not.toContain('/memory')
    await user.type(box, 'so')
    await user.keyboard('{Enter}')
    expect(box.value).toBe('/sources ')
    expect(screen.queryByRole('listbox', { name: 'Commands' })).toBeNull()
  })

  it('regenerates the latest reply, and editing the latest message replaces it and its reply', async () => {
    const user = userEvent.setup()
    render(<App />)
    const box = (await screen.findByPlaceholderText('Message Aielia…')) as HTMLTextAreaElement
    await user.type(box, 'first{Enter}')
    await screen.findByText('echo: first')
    await user.type(box, 'second{Enter}')
    await screen.findByText('echo: second')
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    expect(screen.getAllByRole('button', { name: 'Regenerate reply' })).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Regenerate reply' }))
    await waitFor(() => expect(assistant.turn).toHaveBeenCalledTimes(3))
    expect(assistant.undoLastTurn).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getAllByText('echo: second')).toHaveLength(1))

    await user.click(await screen.findByRole('button', { name: 'Edit and send again' }))
    expect(box.value).toBe('second')
    vi.mocked(assistant.replaceLatestExchange).mockImplementationOnce(async (id: string) => ({ ...(await assistant.undoLastTurn(id)), removedReminders: ['call mom'] }))
    await user.clear(box)
    await user.type(box, 'changed{Enter}')
    await screen.findByText('echo: changed')
    expect(screen.queryByText('echo: second')).toBeNull()
    expect(screen.getByText('echo: first')).toBeInTheDocument()
    expect(assistant.replaceLatestExchange).toHaveBeenLastCalledWith(expect.any(String), { removeReminders: true })
    expect(screen.getByText('Removed the reminder your earlier message set: “call mom”.')).toBeInTheDocument()
  })

  it('still offers Regenerate on the latest reply after "Why?" has added its lines', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(await screen.findByPlaceholderText('Message Aielia…'), 'first{Enter}')
    await screen.findByText('echo: first')
    await user.click(screen.getByRole('button', { name: /Why/ }))
    await user.click(screen.getByRole('button', { name: 'Regenerate reply' }))
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    await waitFor(() => expect(assistant.turn).toHaveBeenCalledTimes(2))
  })

  it('sends an attached file with the message and shows it by name, not by its text', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByPlaceholderText('Message Aielia…')
    await user.upload(screen.getByLabelText('Files to attach'), new File(['the budget is 40'], 'budget.txt', { type: 'text/plain' }))
    await screen.findByRole('button', { name: 'Remove budget.txt' })
    await user.click(screen.getByRole('button', { name: 'Send' }))
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    await waitFor(() => expect(assistant.turn).toHaveBeenCalled())
    const sent = vi.mocked(assistant.turn).mock.calls.at(-1)![0] as string
    expect(sent).toContain('[Attached file: budget.txt]')
    expect(sent).toContain('the budget is 40')
    expect(screen.getByRole('list', { name: 'Attached files' }).textContent).toBe('budget.txt')
    expect(screen.queryByRole('button', { name: 'Remove budget.txt' })).toBeNull()
    expect(document.querySelector('.bubble--user')!.textContent).not.toContain('the budget is 40')
  })

  it('does not send on Enter while an attached file is still being read', async () => {
    const user = userEvent.setup()
    render(<App />)
    const box = await screen.findByPlaceholderText('Message Aielia…')
    await user.type(box, 'see this')
    const slow = new File(['x'], 'slow.txt', { type: 'text/plain' })
    let done = (): void => {}
    const read = new Promise<void>((resolve) => { done = resolve })
    for (const name of ['text', 'arrayBuffer'] as const) {
      const real = slow[name]?.bind(slow)
      Object.defineProperty(slow, name, { value: async () => { await read; return real ? real() : name === 'text' ? 'x' : new TextEncoder().encode('x').buffer } })
    }
    await user.upload(screen.getByLabelText('Files to attach'), slow)
    await screen.findByText('Reading the file…')
    await user.type(box, '{Enter}')
    expect(box).toHaveValue('see this')
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    expect(assistant.turn).not.toHaveBeenCalled()
    done()
    await screen.findByRole('button', { name: 'Remove slow.txt' })
  })

  it('removing an attachment leaves the keyboard on the next one, then in the message box', async () => {
    const user = userEvent.setup()
    render(<App />)
    const box = await screen.findByPlaceholderText('Message Aielia…')
    await user.upload(screen.getByLabelText('Files to attach'), [new File(['a'], 'a.txt', { type: 'text/plain' }), new File(['b'], 'b.txt', { type: 'text/plain' })])
    await user.click(await screen.findByRole('button', { name: 'Remove a.txt' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove b.txt' })).toHaveFocus())
    await user.click(screen.getByRole('button', { name: 'Remove b.txt' }))
    await waitFor(() => expect(box).toHaveFocus())
  })

  it('has the mode box by the message, and "Just answer" is passed on with the turn (CH-3)', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByPlaceholderText('Message Aielia…')
    await user.selectOptions(screen.getByLabelText('When I ask for a change'), 'Just answer')
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'remind me{Enter}')
    await screen.findByText('echo: remind me')
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    expect(vi.mocked(assistant.turn).mock.calls.at(-1)![1]).toMatchObject({ answerOnly: true })
    localStorage.removeItem('aielia.chat-mode')
  })

  it('files attached but not sent do not follow into a new chat, also from an empty one (CH-T10)', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByPlaceholderText('Message Aielia…')
    await user.upload(screen.getByLabelText('Files to attach'), new File(['x'], 'budget.txt', { type: 'text/plain' }))
    await screen.findByRole('button', { name: 'Remove budget.txt' })
    await user.click(screen.getAllByRole('button', { name: 'New chat' })[0])
    expect(screen.queryByRole('button', { name: 'Remove budget.txt' })).toBeNull()
  })

  it('a message sent while the old conversation is still being ended stays, and is answered', async () => {
    let finish: () => void = () => {}
    const user = userEvent.setup()
    render(<App />)
    await user.type(await screen.findByPlaceholderText('Message Aielia…'), 'first{Enter}')
    await screen.findByText('echo: first')
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    vi.mocked(assistant.endSession).mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    await user.click(screen.getAllByRole('button', { name: 'New chat' })[0])
    expect(screen.queryByText('echo: first')).toBeNull()
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'second{Enter}')
    await screen.findByText('echo: second')
    finish()
    await waitFor(() => expect(screen.getByText('echo: second')).toBeTruthy())
  })

  it('"New chat" starts an empty chat without asking, and keeps the old one in the list to reopen', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'hello there{Enter}')
    await screen.findByText('echo: hello there')
    await user.click(screen.getByRole('button', { name: 'Chats' }))
    await screen.findByRole('button', { name: 'hello there' })

    await user.click(screen.getAllByRole('button', { name: 'New chat' })[0])
    expect(screen.queryByText('echo: hello there')).not.toBeInTheDocument()
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'second chat{Enter}')
    await screen.findByText('echo: second chat')

    await user.click(screen.getByRole('button', { name: 'Chats' }))
    await user.click(await screen.findByRole('button', { name: 'hello there' }))
    expect(await screen.findByText('echo: hello there')).toBeInTheDocument()
    expect(screen.queryByText('echo: second chat')).not.toBeInTheDocument()
  })

  it('a chat is renamed by its title, and deleting it asks first', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'trip plan{Enter}')
    await screen.findByText('echo: trip plan')

    await user.click(await screen.findByRole('button', { name: 'Chat name' }))
    await user.clear(screen.getByRole('textbox', { name: 'Chat name' }))
    await user.type(screen.getByRole('textbox', { name: 'Chat name' }), 'Holiday{Enter}')
    await user.click(screen.getByRole('button', { name: 'Chats' }))
    await user.click(await screen.findByRole('button', { name: 'Delete “Holiday”' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('echo: trip plan')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete “Holiday”' }))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('echo: trip plan')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Holiday' })).not.toBeInTheDocument()
  })

  it('a delete cut short by a reload is finished on the next load', async () => {
    localStorage.setItem('aielia.pendingDeletes', JSON.stringify(['cut-short']))
    render(<App />)
    await screen.findByPlaceholderText('Message Aielia…')
    await waitFor(() => expect(localStorage.getItem('aielia.pendingDeletes')).toBe('[]'))
    const assistant = await vi.mocked(PersonalAssistant.create).mock.results.at(-1)!.value
    expect(assistant.deleteConversation).toHaveBeenCalledWith('cut-short')
  })

  it('has no second "⋯" menu in its header: Undo is an ordinary button', async () => {
    render(<App />)
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo last exchange' })).toBeInTheDocument()
  })

  it('a slash command the app does not run is answered with a note and not sent to the model', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.type(screen.getByPlaceholderText('Message Aielia…'), '/memory')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByText(/works only in the terminal version, so nothing was sent/)).toBeInTheDocument()
    expect(screen.queryByText('echo: /memory')).not.toBeInTheDocument()
  })

  it('"Export" downloads the transcript as a markdown file', async () => {
    const user = userEvent.setup()
    URL.createObjectURL = vi.fn(() => 'blob:mock-url')
    URL.revokeObjectURL = vi.fn()
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<App />)

    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'hello there')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('echo: hello there')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(await screen.findByRole('button', { name: 'Download this conversation' }))
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }))

    await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1))
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url'), { timeout: 3000 })
  })

  it('"Export" is disabled with no conversation yet', async () => {
    render(<App />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('button', { name: 'Download this conversation' })).toBeDisabled()
  })

  it('"Undo" removes the last exchange from the screen', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('echo: first message')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Undo last exchange' }))

    await waitFor(() => expect(screen.queryByText('first message')).not.toBeInTheDocument())
    expect(screen.queryByText('echo: first message')).not.toBeInTheDocument()
  })

  it('"Undo" confirms what it removed', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'first message')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('echo: first message')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Undo last exchange' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Removed the last exchange')
  })

  it('"Undo" is disabled with no conversation yet', async () => {
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Undo last exchange' })).toBeDisabled()
  })

  describe('first-load risk-gate demo (plain browser only)', () => {
    it('shows the illustrative approval card before any message, with no live Approve/Deny', async () => {
      render(<App />)
      // Once in the user bubble, once in the approval card's quoted pending message.
      expect(await screen.findAllByText('Delete everything you remember about me.')).toHaveLength(2)
      expect(screen.getByText(/Needs approval — HIGH/)).toBeInTheDocument()
      // Illustrative: no live buttons to resolve it against (no key configured).
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument()
      // Export/Undo still count it as an empty conversation.
      expect(screen.queryByRole('button', { name: 'Export transcript' })).toBeNull()
    })

    it('does not come back for someone with saved chats (CH-T12)', async () => {
      const create = vi.mocked(PersonalAssistant.create)
      const real = create.getMockImplementation()!
      create.mockImplementationOnce(async (...args) => {
        const assistant = await real(...args)
        vi.mocked(assistant.listConversations).mockImplementation(async () => [{ id: 'old', title: 'An earlier chat', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }])
        return assistant
      })
      render(<App />)
      await waitFor(() => expect(screen.queryByText('Delete everything you remember about me.')).toBeNull())
      await screen.findByPlaceholderText('Message Aielia…')
    })

    it('clears once the visitor sends their own first message', async () => {
      const user = userEvent.setup()
      render(<App />)
      await screen.findAllByText('Delete everything you remember about me.')

      await user.type(screen.getByPlaceholderText('Message Aielia…'), 'hello there')
      await user.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => expect(screen.getByText('echo: hello there')).toBeInTheDocument())
      expect(screen.queryByText('Delete everything you remember about me.')).not.toBeInTheDocument()
    })
  })

  it('Settings shows Diagnostics data once loaded (memory, usage, health)', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'hello there')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('echo: hello there')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Settings' }))

    await waitFor(() => expect(screen.getAllByText(/10 in \/ 5 out tokens/).length).toBeGreaterThan(0))
    expect(screen.getByText(/2 messages this session/)).toBeInTheDocument()
    expect(screen.getByText(/proxy reachable/)).toBeInTheDocument()
  })

  describe('createLlmClient backend selection (plain browser — isTauri() is false in jsdom)', () => {
    function seedConfig(patch: Record<string, unknown>): void {
      localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify(patch))
    }

    function lastLlmClient(): unknown {
      const calls = (PersonalAssistant.create as unknown as { mock: { calls: Array<[{ llmClient: unknown }]> } }).mock.calls
      return calls.at(-1)?.[0]?.llmClient
    }

    it('llmBackend "proxy" (default) constructs LLMClient', async () => {
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastLlmClient()).toBeInstanceOf(LLMClient)
    })

    it('llmBackend "anthropic" constructs AnthropicLLMClient', async () => {
      seedConfig({ llmBackend: 'anthropic', apiKey: 'sk-ant-test' })
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastLlmClient()).toBeInstanceOf(AnthropicLLMClient)
    })

    it('a local server\'s own models are offered in the picker by the composer (CH-T9)', async () => {
      seedConfig({ llmBackend: 'local', localUrl: 'http://127.0.0.1:9/v1', model: 'llama3.1' })
      const real = globalThis.fetch
      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) =>
        String(url).endsWith('/v1/models') ? new Response(JSON.stringify({ data: [{ id: 'llama3.1' }, { id: 'qwen3' }] })) : new Response('', { status: 404 })) as typeof fetch
      try {
        const user = userEvent.setup()
        render(<App />)
        await user.click(await screen.findByRole('button', { name: 'Model for the chat: choose from the list' }))
        expect(await screen.findByRole('button', { name: 'qwen3' })).toBeInTheDocument()
      } finally {
        globalThis.fetch = real
      }
    })

    it('llmBackend "openai" constructs OpenAICompatibleLLMClient', async () => {
      seedConfig({ llmBackend: 'openai', apiKey: 'sk-openai-test' })
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastLlmClient()).toBeInstanceOf(OpenAICompatibleLLMClient)
    })

    it('llmBackend "openrouter" constructs OpenAICompatibleLLMClient', async () => {
      seedConfig({ llmBackend: 'openrouter', apiKey: 'sk-or-test' })
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastLlmClient()).toBeInstanceOf(OpenAICompatibleLLMClient)
    })

    it('llmBackend "claude-cli" degrades to LLMClient (proxy) with a console warning — a plain browser tab can\'t run `claude -p`', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      seedConfig({ llmBackend: 'claude-cli' })
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastLlmClient()).toBeInstanceOf(LLMClient)
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('claude-cli'))
    })
  })

  describe('webTools wiring (T3 — createWebTools is real, not a stub)', () => {
    function seedConfig(patch: Record<string, unknown>): void {
      localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify(patch))
    }

    function lastWebTools(): { search: (query: string) => Promise<unknown> } | undefined {
      const calls = (PersonalAssistant.create as unknown as { mock: { calls: Array<[{ webTools?: { search: (query: string) => Promise<unknown> } }]> } }).mock.calls
      return calls.at(-1)?.[0]?.webTools
    }

    it('enableWeb unset (default) passes no webTools at all', async () => {
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastWebTools()).toBeUndefined()
    })

    it('enableWeb true passes a webTools.search that really calls Brave\'s API via fetch (not a no-op stub)', async () => {
      seedConfig({ enableWeb: true, braveApiKey: 'test-key' })
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      const webTools = lastWebTools()
      expect(webTools?.search).toBeInstanceOf(Function)

      // fetch is stubbed (beforeEach) to reject — this proves search() genuinely reaches the
      // network layer instead of being a silently-inert stub, and that a failure (e.g. the real
      // CORS block a plain browser tab hits against api.search.brave.com, per App.tsx's doc
      // comment) propagates as a rejection for assistant.ts's tool dispatch to catch, not swallow.
      await expect(webTools!.search('test query')).rejects.toThrow()
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining('api.search.brave.com'), expect.anything())
    })
  })

  describe('oneLoopMode wiring (R5 — browser/desktop counterpart of the CLI\'s ASSISTANT_ONE_LOOP)', () => {
    function seedConfig(patch: Record<string, unknown>): void {
      localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify(patch))
    }

    function lastCreateOptions(): { oneLoopMode?: string } {
      const calls = (PersonalAssistant.create as unknown as { mock: { calls: Array<[{ oneLoopMode?: string }]> } }).mock.calls
      return calls.at(-1)?.[0] ?? {}
    }

    it('passes no oneLoopMode by default (PersonalAssistant falls back to DEFAULT_ONE_LOOP_MODE)', async () => {
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastCreateOptions().oneLoopMode).toBeUndefined()
    })

    it('threads a persisted oneLoopMode through to PersonalAssistant.create', async () => {
      seedConfig({ oneLoopMode: 'enabled' })
      render(<App />)
      await waitFor(() => expect(PersonalAssistant.create).toHaveBeenCalled())
      expect(lastCreateOptions().oneLoopMode).toBe('enabled')
    })
  })

  it('a turn outside a chat project keeps the project the assistant was built with (the desktop app: the workspace folder)', async () => {
    const create = vi.mocked(PersonalAssistant.create)
    const fake = create.getMockImplementation()!
    const setActiveProject = vi.fn()
    create.mockImplementationOnce(async (options) => Object.assign(await fake(options), { getActiveProject: () => '/home/me/workspace', setActiveProject }))
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByPlaceholderText('Message Aielia…'), 'hello{Enter}')
    await screen.findByText('echo: hello')
    expect(setActiveProject).toHaveBeenLastCalledWith('/home/me/workspace')
  })

  it('/email never claims that no mail account is connected: the chat does not know, and says where mail is worked on', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByPlaceholderText('Message Aielia…'), '/email review{Enter}')
    expect(await screen.findByText(/on its Email screen/)).toBeInTheDocument()
    expect(screen.queryByText(/No mail account is connected/)).toBeNull()
  })

  describe('Delete everything', () => {
    it('removes the key and token every screen keeps, not only the chat\'s', async () => {
      const user = userEvent.setup()
      const others = ['aielia-write.connection', 'aielia-plan.connection', 'aielia-routines.connection', 'aielia-email.connection', 'aielia.tool-servers']
      for (const key of others) localStorage.setItem(key, JSON.stringify({ provider: 'openrouter', apiKey: 'sk-copy' }))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      render(<App />)
      await user.click(await screen.findByRole('button', { name: 'Settings' }))
      await user.click(await screen.findByRole('button', { name: 'Delete all my data' }))
      await user.click(await screen.findByRole('button', { name: 'Delete everything' }))
      await waitFor(() => expect(others.filter((key) => localStorage.getItem(key) !== null)).toEqual([]))
      expect(localStorage.getItem('buildaharness.personal-assistant.config')).toBeNull()
    })
  })

  describe('/search UI (T6)', () => {
    /** Search is at the top of the Chats list. */
    const openSearch = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      await user.click(screen.getByRole('button', { name: 'Chats' }))
      await user.click(screen.getByRole('button', { name: 'Search' }))
    }

    it('opens the Search panel via the header button and renders results for a query with matches', async () => {
      const user = userEvent.setup()
      render(<App />)

      await openSearch(user)
      expect(screen.getByText('Search', { selector: '.search-panel__title' })).toBeInTheDocument()

      await user.type(screen.getByLabelText('Search past messages'), 'garden')
      await user.click(screen.getByRole('button', { name: 'Search' }))

      // Highlighting splits the snippet across <mark>/<span> nodes — match on the result row's
      // accessible name (aggregated text), not a single text node.
      await waitFor(() => expect(screen.getByRole('button', { name: /a past message about garden/ })).toBeInTheDocument())
    })

    it('shows a clear empty state for a query with no matches', async () => {
      const user = userEvent.setup()
      render(<App />)

      await openSearch(user)
      await user.type(screen.getByLabelText('Search past messages'), 'nomatch')
      await user.click(screen.getByRole('button', { name: 'Search' }))

      await waitFor(() => expect(screen.getByText('No results for "nomatch".')).toBeInTheDocument())
    })

    it('"← Back" returns to the chat view', async () => {
      const user = userEvent.setup()
      render(<App />)

      await openSearch(user)
      await user.click(screen.getByRole('button', { name: '← Back' }))

      expect(screen.getByPlaceholderText('Message Aielia…')).toBeInTheDocument()
    })
  })
})
