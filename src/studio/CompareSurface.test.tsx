import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { packProject, projectFromDesign } from '@buildaharness/project'
import { CompareSurface } from './CompareSurface'
import { openProjectStore } from './project-store'

afterEach(cleanup)
const ref = join(__dirname, '../../packages/doc-triage-reference')
const design = JSON.parse(readFileSync(join(ref, 'design/doc-triage.app.json'), 'utf8'))
const caseText = readFileSync(join(ref, 'cases/01-good-answers.json'), 'utf8')
const bah = (name: string, cases: { name: string; text: string }[]): Uint8Array => {
  const packed = packProject(projectFromDesign(design, { name, id: name, cases }))
  if (!packed.ok) throw new Error(JSON.stringify(packed.issues))
  return packed.bytes
}
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('Compare versions', () => {
  it('asks for two kept projects first', async () => {
    const store = await openProjectStore({ factory: new IDBFactory() })
    render(<CompareSurface store={store} />)
    await waitFor(() => expect(screen.getByText(/Keep two projects/)).toBeTruthy())
  })

  it("runs the first project's cases on both designs and reports what a change breaks", async () => {
    const store = await openProjectStore({ factory: new IDBFactory() })
    await store.put('before', bah('before', [{ name: 'one.json', text: caseText }, { name: 'two.json', text: caseText }]))
    await store.put('after', bah('after', []))
    const seen: number[] = []
    let n = 0
    const run = async (_d: unknown, cases: { name: string; text: string }[]) => {
      seen.push(cases.length)
      const second = n++ === 1
      return { ok: true as const, ms: {}, results: cases.map((c) => ({ name: c.name, ok: !(second && c.name === 'two.json'), problems: second && c.name === 'two.json' ? ['the file was moved without asking'] : [] })) }
    }
    render(<CompareSurface store={store} run={run} />)
    await waitFor(() => expect(screen.getByLabelText('Before')).toBeTruthy())
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(2))
    choose('Before', 'before')
    choose('After', 'after')
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await waitFor(() => expect(screen.getByLabelText('Comparison')).toBeTruthy(), { timeout: 5000 })
    expect(seen).toEqual([2, 2])
    expect(screen.getByRole('status').textContent).toContain('1 newly failing')
    expect(screen.getByText('the file was moved without asking')).toBeTruthy()
  })

  it('says to compare versions of one app when the second design cannot take the first one\'s cases', async () => {
    const store = await openProjectStore({ factory: new IDBFactory() })
    await store.put('a', bah('a', [{ name: 'one.json', text: caseText }]))
    await store.put('b', bah('b', []))
    let n = 0
    const run = async () => (n++ === 0 ? { ok: true as const, ms: {}, results: [] } : { ok: false as const, message: "The design's cases cannot be used: x is not an action of the design" })
    render(<CompareSurface store={store} run={run} />)
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(2))
    choose('Before', 'a')
    choose('After', 'b')
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Compare two versions of the same app'))
  })

  it('says so when the first project has no cases', async () => {
    const store = await openProjectStore({ factory: new IDBFactory() })
    await store.put('a', bah('a', []))
    await store.put('b', bah('b', []))
    render(<CompareSurface store={store} run={async () => ({ ok: true, ms: {}, results: [] })} />)
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(2))
    choose('Before', 'a')
    choose('After', 'b')
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('no cases'))
  })
})
