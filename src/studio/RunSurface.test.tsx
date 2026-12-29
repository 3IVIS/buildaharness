import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Run, RunSurface } from './RunSurface'
import { toy, toyDesign } from './run-fixture'
import { packProject, projectFromDesign } from '@buildaharness/project'
import { DESIGN_HANDOFF_KEY } from './handoff'
import { studioKey } from './session-key'

afterEach(() => { cleanup(); studioKey.clear() })

const txt = (name: string, text: string) => new File([text], name, { type: 'text/plain' })

describe('the Run panel', () => {
  it('says plainly when no template was built into this copy', () => {
    render(<RunSurface templates={[]} />)
    expect(screen.getByText(/No template was built/)).toBeTruthy()
  })

  it('says what to do before running: a key and documents are missing, then neither is', async () => {
    render(<Run template={toy({ keys: [] })} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'count' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 15000 })
    const hint = () => screen.queryByLabelText('Before you run')?.textContent ?? ''
    expect(hint()).toContain('add documents in the Documents section above')
    fireEvent.change(screen.getByLabelText('Add documents'), { target: { files: [txt('a.txt', 'A')] } })
    await waitFor(() => expect(screen.getByText('a.txt')).toBeTruthy())
    expect(hint()).not.toContain('add documents')
    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }))
    await waitFor(() => expect(screen.queryByText('a.txt')).toBeNull())
  })

  it('adds documents, runs an action, asks before changing the tab\'s copy, and shows what happened', async () => {
    render(<Run template={toy({ keys: [] })} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'count' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(screen.getByLabelText('Add documents'), { target: { files: [txt('a.txt', 'A'), txt('b.pdf', 'x')] } })
    await waitFor(() => expect(screen.getByText('a.txt')).toBeTruthy())
    expect(screen.getByText(/b\.pdf: type \.pdf is not read/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'count' }))
    await waitFor(() => expect(screen.getByText('Counting: 1 of 1')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'remove' }))
    await waitFor(() => expect(screen.queryByLabelText('Needs your approval')).toBeTruthy())
    expect(screen.getByText(/It changes the copy of the files kept in this tab; your own folder is not touched/)).toBeTruthy()
  })

  it('holds the key for the tab and never prints it', async () => {
    render(<Run template={toy({ keys: [] })} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'count' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-ant-secret-xyz-0123456789' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Forget the key' })).toBeTruthy())
    expect(document.body.innerHTML).not.toContain('sk-ant-secret-xyz-0123456789')
  })

  it('keeps a project in this browser, lists it, opens it again and removes it', async () => {
    const base = toy({ keys: [] })
    const t = { ...base, manifest: { ...base.manifest, id: 'doc-triage', version: String((toyDesign() as { identity: { version: string } }).identity.version) }, project: { design: toyDesign(), cases: [] } }
    render(<RunSurface templates={[t]} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Keep this project here' })).toBeTruthy(), { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: 'Keep this project here' }))
    const open = await screen.findByRole('button', { name: /^Open (?!the design)/ }, { timeout: 5000 })
    expect(screen.getByText(/no key, no documents/)).toBeTruthy()
    fireEvent.click(open)
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Opened/), { timeout: 5000 })
    fireEvent.click(await screen.findByRole('button', { name: /^Remove (?!all)/ }, { timeout: 5000 }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Open (?!the design)/ })).toBeNull(), { timeout: 5000 })
  })

  it('runs all the cases in the tab and says which fail and why', async () => {
    const base = toy({ keys: [] })
    const t = { ...base, project: { design: toyDesign(), cases: [{ name: 'a.json', text: '{}' }, { name: 'b.json', text: '{}' }] }, runCases: async () => [{ name: 'a.json', ok: true, problems: [] }, { name: 'b.json', ok: false, problems: ['records[x]: expected 1, got 2'] }] }
    render(<Run template={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run all cases (2)' }))
    await waitFor(() => expect(screen.getByText('1 of 2 cases fail.')).toBeTruthy())
    expect(screen.getByText('records[x]: expected 1, got 2')).toBeTruthy()
    expect(screen.getByText(/passes: a\.json/)).toBeTruthy()
  })

  it('keeps usage counts off until they are turned on, and says nothing is sent', () => {
    render(<Run template={toy({ keys: [] })} />)
    const box = screen.getByLabelText('Keep simple counts on this device') as HTMLInputElement
    expect(box.checked).toBe(false)
    expect(screen.getByText(/Nothing is sent anywhere/)).toBeTruthy()
  })

  it('shows the generated code of the app on request, read only', async () => {
    const base = toy({ keys: [] })
    render(<Run template={{ ...base, sources: async () => [{ path: 'src/app.ts', text: 'export const app = 1' }, { path: 'src/ports.ts', text: 'export const ports = 2' }] }} />)
    expect(screen.queryByLabelText('Source')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show the code' }))
    await waitFor(() => expect(screen.getByLabelText('Source').textContent).toBe('export const app = 1'), { timeout: 5000 })
    fireEvent.change(screen.getByLabelText('File'), { target: { value: 'src/ports.ts' } })
    expect(screen.getByLabelText('Source').textContent).toBe('export const ports = 2')
  })

  it('says in plain words what the app can do, asks first, reads and sends', () => {
    render(<Run template={toy({ keys: [] })} />)
    const section = screen.getByLabelText('What this app does')
    expect(section.textContent).toContain('What leaves this machine')
    expect(section.textContent).toContain('It never')
  })

  it('says what could go wrong, step by step, from the parts the design uses', () => {
    const base = toy({ keys: [] })
    render(<Run template={{ ...base, project: { design: toyDesign(), cases: [] } }} />)
    const section = screen.getByLabelText('What this app does')
    expect(section.textContent).toContain('What could go wrong')
    expect(section.textContent).toMatch(/reads/)
    expect(section.textContent).toContain('It does not ask first on its own.')
  })

  it('tells the person how to take the project to their own machine, and that the local runtime is not released yet', () => {
    render(<Run template={toy({ keys: [] })} />)
    const section = screen.getByLabelText('Project')
    expect(section.textContent).toContain('bah test file.bah')
    expect(section.textContent).toContain('not released yet')
  })
})

describe('opening a project from a link', () => {
  afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear() })

  it('fetches the file, describes a project that is not a template, and opens its design in the design view only when asked', async () => {
    const packed = packProject(projectFromDesign(toyDesign(), { id: 'someone-elses', name: 'Someone else\'s app' }))
    if (!packed.ok) throw new Error(JSON.stringify(packed.issues))
    vi.stubGlobal('fetch', async () => new Response(packed.bytes as unknown as BodyInit))
    render(<RunSurface templates={[toy({ keys: [] })]} />)
    fireEvent.change(screen.getByLabelText('Open from a link'), { target: { value: 'https://example.com/app.bah' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(screen.getByText(/not one of the templates built into this Studio/)).toBeTruthy())
    expect(sessionStorage.getItem(DESIGN_HANDOFF_KEY)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open in the design view' }))
    expect(JSON.parse(sessionStorage.getItem(DESIGN_HANDOFF_KEY)!).identity).toBeDefined()
  })

  it('says why when the link cannot be read', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 404 }))
    render(<RunSurface templates={[toy({ keys: [] })]} />)
    fireEvent.change(screen.getByLabelText('Open from a link'), { target: { value: 'https://example.com/missing.bah' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(screen.getByText(/answered 404/)).toBeTruthy())
  })
})
