import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, cleanup, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryAdapterArticleStore, createMemoryArticleStore, type ArticleStore, type PersonalAssistant } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { CHAT_LINES_KEY, WriteApp } from './WriteApp'
import { declineDialog } from './dialog-test-utils'
import { putDraft, readDraft, dropDrafts } from '../shared-ui/drafts'
import { textKey } from './box-text'
import { assembleWriteServices } from './write-services'
import { adjust } from '../test-menu'

vi.mock('./file-text', () => ({ readFileText: async (file: File) => (await file.text()).replace('%PDF', '').trim() }))

// Deleting one article takes everything kept for it and nothing kept for another.

async function setup(store: ArticleStore, hold?: Promise<void>) {
  const forgotten = vi.fn(async (_session: string, _asked: unknown) => undefined)
  const llm = {
    callChatStructured: async (_m: unknown, _t?: unknown, o?: { onUsage?: (u: { inputTokens: number; outputTokens: number; costUsd: number }) => void }) => { o?.onUsage?.({ inputTokens: 10, outputTokens: 2, costUsd: 0.001 }); await hold; return { content: JSON.stringify({ claims: [], affected: [], articleId: null, ops: [], intent: 'check' }) } },
  } as unknown as ILLMClient
  const s = await assembleWriteServices({ store, llm, buildAssistant: async () => ({ turn: async () => ({ reply: 'Noted.' }), setModel: () => undefined, forgetExchanges: forgotten }) as unknown as PersonalAssistant })
  return { s, forgotten }
}

async function twoArticles(store: ArticleStore) {
  const { s, forgotten } = await setup(store)
  const keep = await s.service.create('Keep me', '# Keep me\n\nThe kept text.')
  const drop = await s.service.create('Drop me', '# Drop me\n\nThe dropped text.')
  await s.service.saveVersion(keep, 'kept version')
  await s.service.saveVersion(drop, 'dropped version')
  await s.port.setActive(drop)
  await store.setSetting(CHAT_LINES_KEY, [
    { id: 1, from: 'you', text: 'about the dropped one', articleId: drop },
    { id: 2, from: 'aielia', text: 'dropped answer', session: true, articleId: drop },
    { id: 3, from: 'you', text: 'about the kept one', articleId: keep },
    { id: 4, from: 'aielia', text: 'kept answer', session: true, articleId: keep },
    { id: 5, from: 'aielia', text: 'an old line with no article' },
  ])
  return { s, forgotten, keep, drop }
}

const menu = async (item: RegExp): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: 'Article' }))
  await userEvent.click(screen.getByRole('button', { name: item }))
}
const box = (): HTMLTextAreaElement => screen.getByLabelText('Article text') as HTMLTextAreaElement
const storedChat = async (store: ArticleStore): Promise<string[]> => ((await store.getSetting(CHAT_LINES_KEY)) as { text: string }[]).map((l) => l.text)

afterEach(() => { cleanup(); dropDrafts(); localStorage.clear() })

describe('Delete article', () => {
  for (const [host, make] of [
    ['the in-memory store', createMemoryArticleStore],
    ['the store on a key-value adapter (web and desktop)', () => createMemoryAdapterArticleStore(new InMemoryAdapter())],
  ] as const) {
    it(`removes the article, its drafts and its chat, and leaves the other untouched: ${host}`, async () => {
      const store = make()
      const { s, forgotten, keep, drop } = await twoArticles(store)
      putDraft(`write:${drop}:add`, { base: '""', value: 'typed for the dropped one' })
      putDraft(`write:${keep}:add`, { base: '""', value: 'typed for the kept one' })
      const before = JSON.stringify(await store.load(keep))
      render(<WriteApp services={s} />)
      await waitFor(() => expect(box().value).toContain('dropped text'))

      await menu(/^Delete article…/)
      expect(screen.getByRole('dialog')).toHaveTextContent('Delete “Drop me”?')
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete article' }))

      await waitFor(() => expect(box().value).toContain('kept text'))
      expect((await s.service.list()).map((a) => a.id)).toEqual([keep])
      expect(await store.load(drop)).toBeUndefined()
      expect(JSON.stringify(await store.load(keep))).toBe(before)
      expect(readDraft(`write:${drop}:add`)).toBeUndefined()
      expect(readDraft(textKey(drop))).toBeUndefined()
      expect(readDraft(`write:${keep}:add`)?.value).toBe('typed for the kept one')
      await waitFor(async () => expect(await storedChat(store)).toEqual(['about the kept one', 'kept answer', 'an old line with no article']))
      expect(forgotten).toHaveBeenCalledWith('write', [{ text: 'about the dropped one', gone: true }, { text: 'about the kept one', gone: false }])
    })
  }

  it('does nothing on Cancel', async () => {
    const store = createMemoryArticleStore()
    const { s, drop } = await twoArticles(store)
    render(<WriteApp services={s} />)
    await waitFor(() => expect(box().value).toContain('dropped text'))
    await menu(/^Delete article…/)
    await declineDialog()
    expect(await store.load(drop)).toBeDefined()
    expect(await storedChat(store)).toHaveLength(5)
  })

  it('leaves the empty state, with no chat, after the last one', async () => {
    const store = createMemoryArticleStore()
    const { s, forgotten } = await setup(store)
    await s.service.create('Only', '# Only\n\nText.')
    await store.setSetting(CHAT_LINES_KEY, [{ id: 1, from: 'aielia', text: 'an old line with no article' }])
    render(<WriteApp services={s} />)
    await waitFor(() => expect(box().value).toContain('Text.'))
    await menu(/^Delete article…/)
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete article' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Article' })).toHaveTextContent('No articles yet'))
    expect(await s.service.list()).toEqual([])
    expect(forgotten).toHaveBeenCalledWith('write', 'all')
    await waitFor(async () => expect(await storedChat(store)).toEqual([]))
    await userEvent.click(screen.getByRole('button', { name: 'Article' }))
    expect(screen.getByRole('button', { name: /^Delete article…/ })).toBeDisabled()
  })

  it('is refused while a job is running on the article', async () => {
    const store = createMemoryArticleStore()
    let release!: () => void
    const { s } = await setup(store, new Promise<void>((r) => { release = r }))
    const id = await s.service.create('Busy', '# Busy\n\nThe p99 was 18 ms.')
    render(<WriteApp services={s} />)
    await waitFor(() => expect(box().value).toContain('p99'))
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Panels' })).getByRole('button', { name: 'Chat' }))
    adjust(/factual claims/)
    await screen.findByRole('button', { name: 'Stop' })
    await menu(/^Delete article…/)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await screen.findAllByText(/is being worked on, so it was not deleted/)).length).toBeGreaterThan(0)
    expect(await store.load(id)).toBeDefined()
    release()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull())
  })

  it('takes what an import said about the new article along, and leaves those of the other', async () => {
    const store = createMemoryArticleStore()
    const { s } = await setup(store)
    await s.service.create('First', '# First\n\nText.')
    await store.setSetting(CHAT_LINES_KEY, [{ id: 1, from: 'aielia', text: 'an old line with no article' }])
    render(<WriteApp services={s} />)
    await waitFor(() => expect(box().value).toContain('Text.'))
    await userEvent.upload(screen.getByLabelText('Choose an exported article'), new File(['# Second\n\nImported.'], 'second.md', { type: 'text/markdown' }))
    await waitFor(() => expect(box().value).toContain('Imported.'))
    await waitFor(async () => expect((await storedChat(store)).length).toBeGreaterThan(1))
    await menu(/^Delete article…/)
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete article' }))
    await waitFor(async () => expect(await storedChat(store)).toEqual(['an old line with no article']))
  })

  it('imports a PDF as a copy of its words, and says so when it has none', async () => {
    const store = createMemoryArticleStore()
    const { s } = await setup(store)
    await s.service.create('First', '# First\n\nText.')
    render(<WriteApp services={s} />)
    await waitFor(() => expect(box().value).toContain('Text.'))
    await userEvent.upload(screen.getByLabelText('Choose an exported article'), new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }))
    expect((await screen.findAllByText(/scan\.pdf: has no text I can read/)).length).toBeGreaterThan(0)
    await userEvent.upload(screen.getByLabelText('Choose an exported article'), new File(['%PDF Words from the report.'], 'report.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(box().value).toContain('Words from the report.'))
    expect((await s.service.list()).length).toBe(2)
  })
})
