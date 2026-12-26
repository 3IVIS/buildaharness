import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryArticleStore, type PersonalAssistant } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { WriteApp, CHAT_LINES_KEY } from './WriteApp'
import { assembleWriteServices, type WriteServices } from './write-services'
import { answerDialog } from './dialog-test-utils'
import { createSampleServices } from './sample-services'

// Findings of the click-through review of Write: what the page says when nothing happened, and where things end up.
const TEXT = '# Post\n\n## Latency\n\nThe p99 was 18 ms. It is quick.\n'
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear() })

async function make(structured: (system: string) => Promise<unknown>, extra: Partial<Parameters<typeof assembleWriteServices>[0]> = {}): Promise<{ s: WriteServices; store: ReturnType<typeof createMemoryArticleStore>; id: string }> {
  const store = createMemoryArticleStore()
  const call = async (messages: { role: string; content: string }[]): Promise<{ content: string }> => ({ content: JSON.stringify(await structured(messages.find((m) => m.role === 'system')!.content)) })
  const s = await assembleWriteServices({ store, llm: { callChatStructured: call } as unknown as ILLMClient, buildAssistant: async () => ({ turn: async () => ({ reply: 'Noted.' }), setModel: () => undefined, clearSession: async () => undefined }) as unknown as PersonalAssistant, ...extra })
  const id = await s.service.create('Post', TEXT)
  return { s, store, id }
}
const rail = (name: string): HTMLElement => within(screen.getByRole('navigation', { name: 'Panels' })).getByRole('button', { name })
const open = async (s: WriteServices, onDeleted?: () => void): Promise<void> => {
  render(<WriteApp services={s} onDeleted={onDeleted} />)
  await waitFor(() => expect((screen.getByLabelText('Article text') as HTMLTextAreaElement).value).toBe(TEXT))
}
const refusing = async (): Promise<never> => { throw new Error('401 invalid key') }
const withComment = async (m: Awaited<ReturnType<typeof make>>): Promise<void> => { await m.s.service.addComment(m.id, { start: TEXT.indexOf('It is'), end: TEXT.indexOf('It is') + 5 }, 'warmer') }
const issues = async (): Promise<HTMLElement> => { await userEvent.click(rail('Issues')); return screen.getByRole('region', { name: 'Issues' }) }
const pickArticle = async (name: string): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: 'Article' }))
  await userEvent.click(within(screen.getByRole('listbox', { name: 'Articles' })).getByRole('button', { name }))
}

describe('a failed or empty action does not report success', () => {
  it('Resolve all with a refused key says why, not that the article is updated', async () => {
    const m = await make(refusing)
    await withComment(m)
    await open(m.s)
    await userEvent.click(within(await issues()).getByRole('button', { name: 'Resolve all' }))
    expect((await screen.findAllByText(/did not work: 401 invalid key/)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/The article is updated/)).toBeNull()
  })

  it('Resolve all that changes nothing says so', async () => {
    const m = await make(async () => ({ suggestions: [] }))
    await withComment(m)
    await open(m.s)
    await userEvent.click(within(await issues()).getByRole('button', { name: 'Resolve all' }))
    expect((await screen.findAllByText(/Nothing in the article changed/)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/The article is updated/)).toBeNull()
  })
})

describe('jobs and the open article', () => {
  it('says which article a result is for when the writer moved on, and another article opens without a line left hanging', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((r) => { release = r })
    let asked = false
    const m = await make(async () => { asked = true; await gate; return { suggestions: [] } })
    await m.s.service.create('Other', '# Other\n')
    await withComment(m)
    await m.s.port.setActive(m.id)
    await open(m.s)
    await userEvent.click(within(await issues()).getByRole('button', { name: 'Resolve all' }))
    await waitFor(() => expect(asked).toBe(true))
    await pickArticle('Other')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Article' }))
    await act(async () => release())
    expect(await screen.findByText(/That was for “Post”, not the article open now/)).toBeInTheDocument()
    expect(screen.queryByText('Opening the article')).toBeNull()
  })

  it('an empty name is answered', async () => {
    const m = await make(refusing)
    await open(m.s)
    await userEvent.click(screen.getByRole('button', { name: 'Article' }))
    await userEvent.click(screen.getByRole('button', { name: 'New article…' }))
    await answerDialog('')
    expect((await screen.findAllByText(/No name was typed/)).length).toBeGreaterThan(0)
  })

  it('deleting everything leaves a line saying so for the page that starts afresh', async () => {
    const m = await make(refusing)
    let deleted = false
    await open(m.s, () => { deleted = true })
    await userEvent.click(rail('Settings'))
    await userEvent.click(screen.getByRole('button', { name: 'Delete all my data' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete everything' }))
    await waitFor(() => expect(deleted).toBe(true))
    cleanup()
    expect((await m.store.getSetting(CHAT_LINES_KEY) as { text: string }[]).map((l) => l.text)).toEqual(['All your data was deleted.'])
  })
})

describe('small things', () => {
  it('accepting a suggestion keeps the focus in the list', async () => {
    const m = await make(async () => ({ suggestions: [{ quote: 'It is quick.', replacement: 'It is fast.', reason: 'r' }, { quote: 'The p99 was 18 ms.', replacement: 'The p99 was 19 ms.', reason: 'r' }] }))
    await m.s.service.suggest(m.id, 'tighten')
    await open(m.s)
    const panel = await issues()
    await userEvent.click(within(panel).getByRole('button', { name: /Suggested changes/ }))
    await userEvent.click(within(panel).getAllByRole('button', { name: 'Accept' })[0])
    await waitFor(() => expect(within(panel).getAllByRole('button', { name: 'Accept' })).toHaveLength(1))
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Accept' })))
  })

  it('hiding and showing the box under the text keeps the focus', async () => {
    const m = await make(refusing)
    await open(m.s)
    await userEvent.click(screen.getByRole('button', { name: 'Hide the box under the text' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show the box under the text' }))
    await userEvent.click(screen.getByRole('button', { name: 'Show the box under the text' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide the box under the text' }))
  })

  it('a pasted passage is not listed as “upload”', async () => {
    const m = await make(refusing)
    await m.s.service.updateText(m.id, TEXT, { analyze: false })
    await open(m.s)
    const b = screen.getByLabelText('Article text') as HTMLTextAreaElement
    b.setSelectionRange(TEXT.indexOf('It is'), TEXT.indexOf('It is'))
    fireEvent.select(b)
    const dock = document.querySelector('.write__dock') as HTMLElement
    await userEvent.click(within(dock).getByRole('tab', { name: /Sources/ }))
    await userEvent.type(within(dock).getByPlaceholderText(/Paste a link or a passage/), 'Benchmarks show a p99 of 18 ms under load.{Enter}')
    await waitFor(() => expect(dock.querySelector('.write__dsrcname')).not.toBeNull())
    expect(dock.querySelector('.write__dsrcname')!.textContent).toBe('passage')
  })

  it('comparing with an identical version shows no empty box, and a bad spending cap is explained', async () => {
    const m = await make(refusing)
    await m.s.service.saveVersion(m.id, 'Same')
    await open(m.s)
    await userEvent.click(rail('History'))
    await userEvent.click((await screen.findAllByRole('button', { name: /Compare/ }))[0])
    expect(await screen.findByText(/The text is the same as now/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Changes' })).toBeNull()
    await userEvent.click(rail('Settings'))
    await userEvent.type(screen.getByLabelText('Spending cap'), 'abc')
    await userEvent.tab()
    expect(screen.getByRole('alert')).toHaveTextContent('That is not an amount')
  })
})

describe('what is said where nothing is open or a model is not there', () => {
  it('does not ask for an article above Settings', async () => {
    const m = await make(refusing)
    for (const a of await m.s.service.list()) await m.store.remove(a.id)
    render(<WriteApp services={m.s} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Style' }))
    expect(await screen.findByText('Create or import an article to use the panels.')).toBeInTheDocument()
    await userEvent.click(rail('Settings'))
    expect(screen.queryByText('Create or import an article to use the panels.')).toBeNull()
  })

  it('in the sample, a check says it is a sample', async () => {
    render(<WriteApp services={await createSampleServices()} />)
    await waitFor(() => expect((screen.getByLabelText('Article text') as HTMLTextAreaElement).value).not.toBe(''))
    await userEvent.click(rail('Chat'))
    await userEvent.selectOptions(screen.getByLabelText('Adjust', { selector: 'select' }), 'action:check')
    expect((await screen.findAllByText(/did not work: This is only a sample/)).length).toBeGreaterThan(0)
  })

  it('“Copy formatted” keeps its confirmation on screen', async () => {
    const m = await make(refusing)
    const had = { item: globalThis.ClipboardItem, clip: navigator.clipboard }
    Object.assign(globalThis, { ClipboardItem: class { constructor(readonly items: unknown) {} } })
    const written: { items: Record<string, Blob> }[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async (x: { items: Record<string, Blob> }[]) => void written.push(...x) } })
    try {
      await open(m.s)
      await userEvent.click(screen.getByRole('button', { name: 'Export' }))
      await userEvent.click(screen.getByRole('menuitem', { name: /Copy formatted/ }))
      await waitFor(async () => expect((await m.s.service.get(m.id)).snapshots.some((x) => x.kind === 'published')).toBe(true))
      expect((await screen.findAllByText(/The article was copied with its formatting/)).length).toBeGreaterThan(0)
      expect(screen.queryByText(/Keeping this version: done/)).toBeNull()
      // What is pasted takes the size of where it lands: no font, and no rem (a paste reads it as about one pixel).
      const html = await new Promise<string>((r) => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsText(written[0].items['text/html']) })
      expect(html).toContain('<h1>')
      expect(html).not.toMatch(/font|rem\b/)
      // The same text copied again keeps no new version, and the confirmation still stands.
      await userEvent.click(screen.getByRole('button', { name: 'Export' }))
      await userEvent.click(screen.getByRole('menuitem', { name: /Copy formatted/ }))
      await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
      expect((await screen.findAllByText(/The article was copied with its formatting/)).length).toBeGreaterThan(0)
      expect(screen.queryByText(/Keeping this version: done/)).toBeNull()
    } finally {
      Object.assign(globalThis, { ClipboardItem: had.item })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: had.clip })
    }
  })
})

describe('re-check findings', () => {
  it('closing the version question saves no version and says nothing was done', async () => {
    const m = await make(async () => ({}))
    await open(m.s)
    await userEvent.click(rail('History'))
    const before = (await m.s.service.history(m.id)).length
    await userEvent.click(screen.getByRole('button', { name: /Save version/ }))
    await userEvent.keyboard('{Escape}')
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(await m.s.service.history(m.id)).toHaveLength(before)
    expect(screen.queryByText(/Saving the version/)).toBeNull()
  })

  it('takes the saved theme', async () => {
    localStorage.setItem('buildaharness.personal-assistant.config', JSON.stringify({ theme: 'light' }))
    const m = await make(async () => ({}))
    await open(m.s)
    expect(document.documentElement.dataset.theme).toBe('light')
    delete document.documentElement.dataset.theme
  })

  it('Escape closes the side panel', async () => {
    const m = await make(async () => ({}))
    await open(m.s)
    await userEvent.click(rail('History'))
    expect(document.querySelector('.write__main')!.getAttribute('data-open')).toBe('true')
    await userEvent.keyboard('{Escape}')
    expect(document.querySelector('.write__main')!.getAttribute('data-open')).toBe('false')
  })
})
