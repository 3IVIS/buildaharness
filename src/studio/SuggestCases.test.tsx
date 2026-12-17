import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { inOrder, scriptedModel } from '@buildaharness/runtime/testkit'

vi.mock('./compile', async (original) => ({
  ...(await original<typeof import('./compile')>()),
  // the compiler runs in a real browser (scripts/studio-evidence.mjs); here it answers with what a run would have observed
  compileAndObserveCases: vi.fn(async (_design: unknown, cases: { name: string }[]) => ({
    ok: true as const,
    ms: {},
    observations: cases.map((c, i) => (i === 0 ? { name: c.name, ok: true as const, observed: { calls: [], records: {}, outcomes: [{}], files: {} } } : { name: c.name, ok: false as const, problem: 'The scripted model had no answer.' })),
  })),
}))

import { SuggestCases } from './SuggestCases'

afterEach(cleanup)
const ref = join(__dirname, '../../packages/doc-triage-reference')
const design = JSON.parse(readFileSync(join(ref, 'design/doc-triage.app.json'), 'utf8'))
const cases = ['01-good-answers.json', '03-changed-file-is-judged-again.json'].map((name) => ({ name, text: readFileSync(join(ref, 'cases', name), 'utf8') }))
const scenario = (name: string, run = 'review') => ({ case_version: '0.1', name, files: {}, model: [], steps: [{ run }], expect: {} })

describe('Suggest cases', () => {
  it('suggests scenarios, shows what the design did on each, and adds only the ones kept, with that recorded as the expectation', async () => {
    const added: { name: string; text: string }[][] = []
    render(<SuggestCases design={design} cases={cases} valid onAdd={(a) => added.push(a)} makeClient={() => scriptedModel(inOrder([JSON.stringify([scenario('empty folder'), scenario('odd one')])]))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Suggest 3 cases' }))
    await waitFor(() => expect(screen.getByText('04-empty-folder.json')).toBeTruthy(), { timeout: 5000 })
    expect(screen.getByText('Step 1: nothing to do.')).toBeTruthy()
    expect(screen.getByText('The scripted model had no answer.')).toBeTruthy()
    expect((screen.getByLabelText('05-odd-one.json') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: "Add 1 to this design's cases" }))
    expect(added).toHaveLength(1)
    expect(added[0]!.map((c) => c.name)).toEqual(['04-empty-folder.json'])
    expect(JSON.parse(added[0]![0]!.text).expect).toEqual({ outcomes: [{}], files: {} })
  })

  it('passes what the person wants probed to the model, and leaves it out when empty', async () => {
    const model = scriptedModel(() => JSON.stringify([scenario('probe')]))
    render(<SuggestCases design={design} cases={cases} valid makeClient={() => model} />)
    fireEvent.change(screen.getByLabelText(/What to probe/), { target: { value: 'a document in all capitals' } })
    fireEvent.click(screen.getByRole('button', { name: 'Suggest 3 cases' }))
    await waitFor(() => expect(model.calls.length).toBeGreaterThan(0), { timeout: 5000 })
    expect(model.calls[0]!.user).toContain('Focus on: a document in all capitals')
  })

  it('says what is wrong when the design cannot take the scenarios after every try', async () => {
    render(<SuggestCases design={design} cases={cases} valid makeClient={() => scriptedModel(() => JSON.stringify([scenario('bad', 'no_such_action')]))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Suggest 3 cases' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('No usable scenarios'), { timeout: 8000 })
    expect(screen.getByRole('alert').textContent).toContain('no_such_action')
  })

  it('does nothing until the design is valid', () => {
    render(<SuggestCases design={design} cases={cases} valid={false} />)
    expect((screen.getByRole('button', { name: 'Suggest 3 cases' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
