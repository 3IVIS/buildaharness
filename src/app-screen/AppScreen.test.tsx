// The screen from end to end with a pretend provider and model: a key is taken only with a low limit, files are judged, nothing
// moves without a yes, and it can be undone.
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createMemorySettingsStore, type ILLMClient } from '@buildaharness/runtime'
import { createSessionKeyHolder, openIdbFsBackend } from '@buildaharness/runtime/browser'
import { AppScreen } from './AppScreen'
import { inProcessBox } from './box/in-process'
import { createRunController, type RunTemplate } from './run-controller'
import { sharedApp } from './shared-app'

const design = JSON.parse(readFileSync(join(__dirname, '../../packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8'))
const ANSWER = JSON.stringify({ judged: [{ documentId: 'bill.txt', needsAction: true, reason: 'It asks for payment.' }] })
const model = { callChatSync: async () => ANSWER, callChatStructured: async () => ({ content: ANSWER }), callChat: async function* () { yield ANSWER } } as unknown as ILLMClient

async function open(limit: number | null) {
  const fs = await openIdbFsBackend({ factory: null })
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: { limit, limit_remaining: limit, limit_reset: null } })))
  const controller = (t: RunTemplate) => createRunController(t, { fs, settings: createMemorySettingsStore(), keys: createSessionKeyHolder() })
  const app = sharedApp(design, { client: model, store: createMemorySettingsStore(), port: inProcessBox })
  render(<AppScreen app={app} controller={controller} fetchImpl={fetchImpl as unknown as typeof fetch} />)
  return { fs, fetchImpl }
}

const useKey = (): void => {
  fireEvent.change(screen.getByLabelText(/Your OpenRouter key/), { target: { value: 'sk-or-test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Use this key' }))
}

describe('the shared app screen', () => {
  it('says what the app does and what could go wrong before it asks for a key, and shows the model’s instructions', async () => {
    await open(5)
    const warning = screen.getByRole('region', { name: 'Before you start' })
    expect(warning.textContent).toMatch(/Someone else made this app.*not had an independent security review/)
    expect(warning.textContent).toContain(design.judgements.needs_action.system.slice(0, 60))
    expect(screen.getByRole('region', { name: 'What this app does' }).textContent).toContain(design.actions.move.description)
  })

  it('refuses a key with no limit', async () => {
    await open(null)
    useKey()
    expect((await screen.findByRole('alert')).textContent).toMatch(/no spending limit/)
    expect(screen.queryByText(/Connected to/)).toBeNull()
  })

  it('judges the added files, moves only after a yes, and undoes', async () => {
    const { fs } = await open(5)
    useKey()
    await screen.findByText(/Connected to OpenRouter. This key can spend at most \$5\.00/)
    const text = 'Please pay this bill.'
    fireEvent.change(screen.getByLabelText(/Choose files/), { target: { files: [Object.assign(new File([text], 'bill.txt'), { text: async () => text })] } })
    await screen.findByText('bill.txt')

    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    const answers = await screen.findByRole('region', { name: 'Answers' })
    expect(answers.textContent).toContain('It asks for payment.')

    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    const approval = await screen.findByRole('region', { name: 'Needs your approval' })
    expect(await fs.readTextFile('/docs/bill.txt')).toBe(text)
    expect(approval.textContent).toContain('bill.txt → needs-action/bill.txt')
    fireEvent.click(within(approval).getByRole('button', { name: /approve|move/i }))
    await waitFor(async () => expect(await fs.readTextFile('/docs/needs-action/bill.txt')).toBe(text))

    await waitFor(() => expect((screen.getByRole('button', { name: 'Undo the last move' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Undo the last move' }))
    const back = await screen.findByRole('region', { name: 'Needs your approval' })
    fireEvent.click(within(back).getByRole('button', { name: /approve|move|undo|put/i }))
    await waitFor(async () => expect(await fs.readTextFile('/docs/bill.txt')).toBe(text))

    // the emptied folder the app moved into is not reported as something left out
    await waitFor(() => expect((screen.getByRole('button', { name: 'Review' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    await screen.findByText(/already looked at/)
    expect(screen.queryByText(/\d+ left out/)).toBeNull()

    // and a run the spending limit stops says so
    fireEvent.change(screen.getByLabelText(/Stop after spending/), { target: { value: '0' } })
    const more = 'Another letter.'
    fireEvent.change(screen.getByLabelText(/Choose files/), { target: { files: [Object.assign(new File([more], 'letter.txt'), { text: async () => more })] } })
    await screen.findByText('letter.txt')
    await waitFor(() => expect((screen.getByRole('button', { name: 'Review' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    await screen.findByText('Stopped at your spending limit. Raise it to go on.')
  })
})
