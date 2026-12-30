/** The desktop app switches screens in place. Write is kept while another app is shown, so what it is doing and what is on it stay. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useContext, useEffect, useState } from 'react'

function fakeAssistant() {
  return {
    turn: vi.fn(async () => ({ status: 'ok', reply: 'ok', riskLevel: 'LOW', usage: { inputTokens: 1, outputTokens: 1 } })),
    getTranscript: vi.fn(async () => []),
    getPlanState: vi.fn(async () => null),
    getPlanGraph: vi.fn(async () => null),
    getSpendState: vi.fn(async () => ({ cumulativeCostUsd: 0, cumulativeCalls: 0, cumulativeInputTokens: 0, cumulativeOutputTokens: 0 })),
    getMemorySummary: vi.fn(async () => ({ facts: [], reminders: [], pending: [], experience: { strategyWeights: {}, decompositions: [], recoverySequences: [] } })),
    getLastMemoryInjection: vi.fn(() => undefined),
  }
}

/** A Write screen with something only in memory: a job that ends by itself, and a box. */
const mounts = { write: 0 }
let finishJob: () => void = () => undefined
async function mockScreens(): Promise<void> {
  vi.doMock('./app-switch', async () => {
    const actual = await vi.importActual<typeof import('./app-switch')>('./app-switch')
    return { ...actual, availableApps: () => actual.ALL_APPS, appSwitchHandler: (_c: string, o: { desktop?: (t: string) => void }) => o.desktop }
  })
  vi.doMock('@buildaharness/aielia', async () => {
    const actual = await vi.importActual<typeof import('@buildaharness/aielia')>('@buildaharness/aielia')
    return { ...actual, PersonalAssistant: { create: vi.fn(async () => fakeAssistant()) } }
  })
  const { ScreenVisible } = await import('./shared-ui/screen-visible')
  vi.doMock('./write/WriteHost', () => ({
    default: function FakeWriteHost({ onClose, onOpened }: { onClose: () => void; onOpened?: () => void }) {
      const [done, setDone] = useState(false)
      const visible = useContext(ScreenVisible)
      useEffect(() => { mounts.write++; finishJob = () => setDone(true); onOpened?.() }, []) // eslint-disable-line react-hooks/exhaustive-deps
      return <div><p>{done ? 'job done' : 'job running'}</p><p>{visible ? 'seen' : 'unseen'}</p><input aria-label="Article box" /><button type="button" onClick={onClose}>Leave Write</button></div>
    },
  }))
}

describe('App: switching between apps on the desktop', () => {
  beforeEach(() => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ llmBackend: 'proxy' }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')))
    mounts.write = 0
    vi.resetModules()
  })
  afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules() })

  const goTo = async (user: ReturnType<typeof userEvent.setup>, app: RegExp) => {
    await user.click(screen.getByTitle(/Switch between Aielia/))
    await user.click(screen.getByRole('menuitemradio', { name: app }))
  }

  it('keeps Write, its box and its running job, and keeps the chat box', async () => {
    await mockScreens()
    const { App } = await import('./App')
    render(<App />)
    const chatBox = await screen.findByPlaceholderText('Message Aielia…')
    const user = userEvent.setup()
    fireEvent.change(chatBox, { target: { value: 'not sent yet' } })
    await goTo(user, /Aielia Write/)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Article box' }), { target: { value: 'half a sentence' } })
    fireEvent.click(screen.getByRole('button', { name: 'Leave Write' }))
    expect(await screen.findByPlaceholderText('Message Aielia…')).toHaveValue('not sent yet')
    expect(screen.getByText('unseen')).not.toBeVisible()
    finishJob()
    await goTo(user, /Aielia Write/)
    await waitFor(() => expect(screen.getByText('job done')).toBeVisible())
    expect(screen.getByRole('textbox', { name: 'Article box' })).toHaveValue('half a sentence')
    expect(screen.getByText('seen')).toBeVisible()
    expect(mounts.write).toBe(1)
  })
})
