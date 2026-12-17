import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CasesPanel } from './CasesPanel'
import { compileAndRunCases, whyNotInThePage } from './compile'

vi.mock('./compile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./compile')>()),
  compileAndRunCases: vi.fn(async () => ({ ok: true, ms: { bundle: 12 }, results: [{ name: 'a.json', ok: true, problems: [] }, { name: 'b.json', ok: false, problems: ['records[x]: expected 1, got 2'] }] })),
}))

afterEach(cleanup)
const cases = [{ name: 'a.json', text: '{}' }, { name: 'b.json', text: '{}' }]

describe('whyNotInThePage', () => {
  it('refuses a design with hand-written steps and accepts one without', () => {
    expect(whyNotInThePage({ custom_actions: { x: {} } })).toContain('hand-written')
    expect(whyNotInThePage({ custom_actions: {} })).toBeUndefined()
    expect(whyNotInThePage({})).toBeUndefined()
  })
})

describe('the cases panel', () => {
  it('runs the cases and says which fail and why', async () => {
    render(<CasesPanel design={{}} cases={cases} valid />)
    fireEvent.click(screen.getByRole('button', { name: 'Run the cases on this design (2)' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('1 of 2 cases fail.'))
    expect(screen.getByText('records[x]: expected 1, got 2')).toBeTruthy()
  })
  it('says why it cannot run: problems in the design, or no cases', () => {
    const { rerender } = render(<CasesPanel design={{}} cases={cases} valid={false} />)
    expect((screen.getByRole('button', { name: /^Run the cases/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getAllByText('Fix the problems in the design first.').length).toBeGreaterThan(0)
    rerender(<CasesPanel design={{}} cases={[]} valid />)
    expect(screen.getByText(/came without cases/)).toBeTruthy()
  })

  it('says when files left for a person to write are stand-ins, but only when a case fails', async () => {
    vi.mocked(compileAndRunCases).mockResolvedValueOnce({ ok: true, ms: {}, yours: ['src/chat-hooks.ts'], results: [{ name: 'a.json', ok: false, problems: ['x'] }] })
    render(<CasesPanel design={{}} cases={cases} valid />)
    fireEvent.click(screen.getByRole('button', { name: /^Run the cases/ }))
    await waitFor(() => expect(screen.getByText(/leaves src\/chat-hooks.ts for a person to write/)).toBeTruthy())
    cleanup()
    vi.mocked(compileAndRunCases).mockResolvedValueOnce({ ok: true, ms: {}, yours: ['src/chat-hooks.ts'], results: [{ name: 'a.json', ok: true, problems: [] }] })
    render(<CasesPanel design={{}} cases={cases} valid />)
    fireEvent.click(screen.getByRole('button', { name: /^Run the cases/ }))
    await waitFor(() => expect(screen.getByText(/^All 1 cases pass\./)).toBeTruthy())
    expect(screen.queryByText(/for a person to write/)).toBeNull()
  })
})
