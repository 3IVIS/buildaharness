import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { effectiveSourceStatus } from '@buildaharness/aielia'
import { WriteApp, failureText, CHAT_LINES_KEY } from './WriteApp'
import { createSampleServices, SAMPLE_MESSAGE, SAMPLE_BACKEND } from './sample-services'
import { SAMPLE_ARTICLE_ID, buildSampleChat } from './sample-article'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the keyless sample', () => {
  it('holds one recorded article with something in every pane, and every record points at real text', async () => {
    const s = await createSampleServices()
    expect((await s.service.list()).map((a) => a.id)).toEqual([SAMPLE_ARTICLE_ID])
    const { meta, markdown, snapshots } = await s.service.get(SAMPLE_ARTICLE_ID)
    // Issues: claims without support, a suggestion to review, an open comment, a section to look at, a link to confirm.
    const status = (id: string): string => effectiveSourceStatus(meta.claims.find((c) => c.id === id)!, meta.sources)
    expect(meta.claims.filter((c) => status(c.id) === 'none').length).toBeGreaterThanOrEqual(3)
    expect(meta.claims.some((c) => status(c.id) === 'supported')).toBe(true)
    expect(meta.suggestions.filter((x) => x.state === 'pending').length).toBeGreaterThanOrEqual(1)
    expect(meta.comments.some((c) => c.state === 'open')).toBe(true)
    expect(meta.sections.some((x) => x.review.state === 'needs_review')).toBe(true)
    expect(meta.links.some((l) => l.origin === 'proposed')).toBe(true)
    // Sources, Ideas, Style, History.
    expect(meta.sources.length).toBeGreaterThanOrEqual(2)
    for (const src of meta.sources) expect(src.passage?.trim()).toBeTruthy()
    expect(meta.ideas.filter((i) => i.state === 'open').length).toBeGreaterThanOrEqual(3)
    expect(meta.brief?.audience).toBeTruthy()
    expect(meta.style?.voice).toBeTruthy()
    expect(snapshots.length).toBeGreaterThanOrEqual(2)
    // Every pointer into the text still lands on what it quotes.
    for (const c of meta.claims) expect(markdown).toContain(c.quote)
    for (const x of meta.suggestions.filter((y) => y.state === 'pending')) expect(markdown.slice(x.span.start, x.span.end)).toBe(x.span.quote)
  })

  it('has a recorded chat, behind a line that says it was recorded, and no model was asked', async () => {
    const lines = buildSampleChat()
    expect(lines[0].text).toMatch(/recorded/)
    expect(lines.filter((l) => l.from === 'you').length).toBeGreaterThanOrEqual(4)
    expect(lines.filter((l) => l.from === 'aielia').length).toBeGreaterThanOrEqual(5)
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length)
    const s = await createSampleServices()
    expect(await s.store.getSetting(CHAT_LINES_KEY)).toEqual(lines)
  })

  it('never makes a network call, and a new chat message gets the sample message', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const s = await createSampleServices()
    expect(s.backend).toBe(SAMPLE_BACKEND)
    expect((await s.chat('Check my claims', SAMPLE_ARTICLE_ID)).reply).toBe(`${SAMPLE_MESSAGE}.`)
    // A step that needs a model fails and changes nothing: the pending suggestion that was recorded is still the only one.
    const before = (await s.service.get(SAMPLE_ARTICLE_ID)).meta.suggestions.length
    const r = await s.service.suggest(SAMPLE_ARTICLE_ID, 'Make the intro shorter')
    expect(r.status).toBe('failed')
    expect(r.added).toEqual([])
    expect((await s.service.get(SAMPLE_ARTICLE_ID)).meta.suggestions).toHaveLength(before)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('lets the writer edit by hand, and says it is a sample (not "check your key") when a step needs a model', async () => {
    const s = await createSampleServices()
    const { markdown } = await s.service.get(SAMPLE_ARTICLE_ID)
    const edited = `${markdown}\nOne more line.\n`
    await s.service.updateText(SAMPLE_ARTICLE_ID, edited, { analyze: false })
    expect((await s.service.get(SAMPLE_ARTICLE_ID)).markdown).toBe(edited)
    const text = failureText('The check could not finish', new Error(SAMPLE_MESSAGE), SAMPLE_BACKEND)
    expect(text).toBe(`The check could not finish: ${SAMPLE_MESSAGE}.`)
    expect(text).not.toMatch(/key and the model/)
  })

  it('shows a one-line sample notice with a way to add a key, and shows the recorded chat', async () => {
    const onAddKey = vi.fn()
    const s = await createSampleServices()
    render(<WriteApp services={s} sample={{ onAddKey }} />)
    expect(await screen.findByText('Sample.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reset sample' })).toBeNull()
    expect(await screen.findByDisplayValue(/# Introducing Aielia Write/)).toBeTruthy()
    expect(await screen.findByText(/These are real cases I ran on this article earlier/)).toBeTruthy()
    expect((await screen.findAllByText(/Added 1 suggestion/)).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Add your key' }))
    expect(onAddKey).toHaveBeenCalledTimes(1)
  })

  it('shows no sample notice on a normal page', async () => {
    const s = await createSampleServices()
    render(<WriteApp services={s} />)
    expect(await screen.findByDisplayValue(/# Introducing Aielia Write/)).toBeTruthy()
    expect(screen.queryByText('Sample.')).toBeNull()
  })
})

describe('the sample\'s models', () => {
  it('are the ones its replies are labelled with, and differ from each other', async () => {
    const s = await createSampleServices()
    expect([s.models.chat(), s.models.auto()]).toEqual(['sonnet', 'haiku'])
  })
})

describe('a file of the visitor\'s own, opened without a key', () => {
  it('says it is kept where this browser stores it', async () => {
    const services = { ...(await createSampleServices()), keepsOwn: true }
    render(<WriteApp services={services} sample={{ onAddKey: () => undefined }} />)
    await screen.findByText('Sample.')
    const input = screen.getByLabelText<HTMLInputElement>('Choose an exported article')
    fireEvent.change(input, { target: { files: [new File(['# Kept notes'], 'kept.md', { type: 'text/markdown' })] } })
    await screen.findByText('Your article.')
    expect(screen.getByRole('note').querySelector('.write__sample-phone')?.textContent).toMatch(/Kept in this browser/)
    await services.deleteAllData()
  })

  it('is not labelled as the sample and does not show the sample\'s recorded chat (WR-T5)', async () => {
    const services = await createSampleServices()
    render(<WriteApp services={services} sample={{ onAddKey: () => undefined }} />)
    await screen.findByText(buildSampleChat()[1]!.text.split('\n')[0]!, { exact: false })
    const input = screen.getByLabelText<HTMLInputElement>('Choose an exported article')
    fireEvent.change(input, { target: { files: [new File(['# My own notes\n\nSome words.'], 'notes.md', { type: 'text/markdown' })] } })
    await screen.findByText('Not saved.')
    // A phone hides the long sentences; what it keeps still says the article is lost and where to get a key.
    const banner = screen.getByRole('note')
    expect(banner.querySelector('.write__sample-phone')?.textContent).toMatch(/Lost when you close the page/)
    const link = within(banner).getByRole('link', { name: 'How to get a key' })
    expect(link.closest('.write__sample-long, .write__sample-more')).toBeNull()
    expect(screen.queryByText('Sample.')).toBeNull()
    expect(screen.queryByText(buildSampleChat()[0]!.text, { exact: false })).toBeNull()
    expect(await screen.findByText(/Add your AI key and Aielia can draft a style sheet/)).toBeTruthy()
    expect(screen.queryByText(/could not read a style/)).toBeNull()
  })
})
