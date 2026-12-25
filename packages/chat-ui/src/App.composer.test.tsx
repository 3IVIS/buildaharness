import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** What the composer and the message column do, whatever they are built from. */

interface Turn {
  message: string
  options: { onProgress: (p: unknown) => void; onToken: (t: string) => void; onToolStep: (s: unknown) => void; signal?: AbortSignal }
  finish: (reply: string) => void
}

function fakeAssistant(planState: unknown = null) {
  const turns: Turn[] = []
  const turn = vi.fn((message: string, options: Turn['options']) => new Promise((resolve) => {
    turns.push({ message, options, finish: (reply) => resolve({ status: 'ok', reply, riskLevel: 'LOW' }) })
    options.signal?.addEventListener('abort', () => resolve({ status: 'cancelled', reply: null, reason: 'Stopped by user' }))
  }))
  return {
    turns,
    assistant: {
      turn,
      getTranscript: vi.fn(async () => []),
      listConversations: vi.fn(async () => []),
      noteConversation: vi.fn(async () => {}),
      getPlanState: vi.fn(async () => planState),
      getSpendState: vi.fn(async () => ({ cumulativeCostUsd: 0, cumulativeCalls: 0, cumulativeInputTokens: 0, cumulativeOutputTokens: 0 })),
      getLastMemoryInjection: vi.fn(() => undefined),
    },
  }
}

const scrolls: number[] = []

describe('App — composer and message column', { timeout: 30_000 }, () => {
  beforeEach(() => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
    scrolls.length = 0
  })
  afterEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  async function setup(planState: unknown = null) {
    vi.resetModules()
    const fake = fakeAssistant(planState)
    const create = vi.fn(async () => fake.assistant)
    vi.doMock('@buildaharness/aielia', async () => {
      const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
      return { ...actual, PersonalAssistant: { create } }
    })
    const { App } = await import('./App')
    const user = userEvent.setup()
    const view = render(<App />)
    await waitFor(() => expect(create).toHaveBeenCalled())
    const input = (): HTMLTextAreaElement => screen.getByPlaceholderText(/Message Aielia…|Refine the plan…/)
    return { fake, user, input, view, App }
  }

  async function exchange(s: Awaited<ReturnType<typeof setup>>, text: string): Promise<void> {
    await s.user.type(s.input(), `${text}{Enter}`)
    await waitFor(() => expect(s.fake.turns.length).toBeGreaterThan(0))
    s.fake.turns.at(-1)!.finish(`echo: ${text}`)
    await screen.findByText(`echo: ${text}`)
  }

  it('Escape and Cancel each leave an edit of the last message, emptying the box', async () => {
    const s = await setup()
    await exchange(s, 'first')
    await s.user.click(await screen.findByRole('button', { name: 'Edit and send again' }))
    expect(s.input()).toHaveValue('first')
    expect(s.input()).toHaveFocus()
    await s.user.keyboard('{Escape}')
    expect(screen.queryByText(/Editing your last message/)).toBeNull()
    expect(s.input()).toHaveValue('')
    await s.user.click(screen.getByRole('button', { name: 'Edit and send again' }))
    await s.user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(s.input()).toHaveValue('')
    expect(s.input()).toHaveFocus()
  })

  it('the command list is walked with the arrows, taken with Tab or Enter and closed with Escape', async () => {
    const s = await setup()
    await s.user.type(s.input(), '/')
    const options = (): HTMLElement[] => screen.getAllByRole('option')
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')
    await s.user.keyboard('{ArrowDown}')
    expect(options()[1]).toHaveAttribute('aria-selected', 'true')
    const second = options()[1]!.querySelector('code')!.textContent!
    await s.user.keyboard('{Tab}')
    expect(s.input()).toHaveValue(`${second} `)
    expect(s.input()).toHaveFocus()
    await s.user.clear(s.input())
    await s.user.type(s.input(), '/w')
    await s.user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox', { name: 'Commands' })).toBeNull()
    expect(s.input()).toHaveValue('/w')
    expect(s.fake.turns).toHaveLength(0)
  })

  it('pasted and dropped files are attached; removing one keeps the keyboard with the files or the box', async () => {
    const s = await setup()
    const file = (name: string): File => new File(['hello'], name, { type: 'text/plain' })
    fireEvent.paste(s.input(), { clipboardData: { files: [file('pasted.txt')] } })
    await screen.findByRole('button', { name: 'Remove pasted.txt' })
    fireEvent.drop(s.input(), { dataTransfer: { files: [file('dropped.txt')], types: ['Files'] } })
    await screen.findByRole('button', { name: 'Remove dropped.txt' })
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    await s.user.click(screen.getByRole('button', { name: 'Remove dropped.txt' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove pasted.txt' })).toHaveFocus())
    await s.user.click(screen.getByRole('button', { name: 'Remove pasted.txt' }))
    await waitFor(() => expect(s.input()).toHaveFocus())
  })

  it('leaves a drag of text to the box', async () => {
    const s = await setup()
    const drop = { dataTransfer: { files: [], types: ['text/plain'] } }
    expect(fireEvent.dragOver(s.input(), drop)).toBe(true)
    expect(fireEvent.drop(s.input(), drop)).toBe(true)
  })

  it('keeps a draft when the screen is drawn again', async () => {
    const s = await setup()
    await s.user.type(s.input(), 'half a thought')
    s.view.unmount()
    render(<s.App />)
    expect(await screen.findByPlaceholderText('Message Aielia…')).toHaveValue('half a thought')
  })

  it('remembers the mode that was chosen', async () => {
    const s = await setup()
    await s.user.selectOptions(screen.getByRole('combobox', { name: 'When I ask for a change' }), 'answer')
    expect(localStorage.getItem('aielia.chat-mode')).toBe('answer')
  })

  it('asks for a refinement while a plan is being drafted', async () => {
    const s = await setup({ mode: 'drafting', tasks: [], templateName: 'x' })
    await exchange(s, 'make a plan')
    expect(await screen.findByPlaceholderText('Refine the plan…')).toBeInTheDocument()
  })

  it('shows what the turn is doing: the step, the tool calls and the reply as it is written', async () => {
    const s = await setup()
    await s.user.type(s.input(), 'go{Enter}')
    await waitFor(() => expect(s.fake.turns).toHaveLength(1))
    expect(await screen.findByText(/thinking…/)).toBeInTheDocument()
    s.fake.turns[0]!.options.onProgress({ stepsUsed: 2, maxSteps: 9 })
    expect(await screen.findByText(/Step 2 of 9/)).toBeInTheDocument()
    s.fake.turns[0]!.options.onToolStep({ summary: 'Read notes.txt' })
    expect(await screen.findByText(/Read notes\.txt/)).toBeInTheDocument()
    s.fake.turns[0]!.options.onToken('Half an ans')
    expect(await screen.findByText('Half an ans')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
    s.fake.turns[0]!.finish('The whole answer')
    expect(await screen.findByText('The whole answer')).toBeInTheDocument()
    expect(screen.queryByText(/Step 2 of 9/)).toBeNull()
  })

  it('goes to the newest message, and leaves an empty chat where it is', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500)
    const set = vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation((v) => { scrolls.push(v) })
    const scrollTo = vi.fn((o: { top: number }) => { scrolls.push(o.top) })
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo })
    try {
      const s = await setup()
      expect(scrolls).not.toContain(500)
      await exchange(s, 'first')
      expect(scrolls).toContain(500)
    } finally {
      set.mockRestore()
      delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
    }
  })
})
