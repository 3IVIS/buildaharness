import { afterEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, cleanup, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryArticleStore, type ArticleStore, type PersonalAssistant } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { CHAT_LINES_KEY, DELETED_SIGNAL_KEY, WriteApp } from './WriteApp'
import { readDraft, dropDrafts } from '../shared-ui/drafts'
import { textKey } from './box-text'
import { assembleWriteServices } from './write-services'

// An article deleted in another tab: this one, which still holds it, writes nothing of it back and keeps its work on the others.

async function open(store: ArticleStore) {
  const llm = { callChatStructured: async () => ({ content: JSON.stringify({ claims: [], affected: [], articleId: null, ops: [], intent: 'answer' }) }) } as unknown as ILLMClient
  return assembleWriteServices({ store, llm, buildAssistant: async () => ({ turn: async () => ({ reply: 'Noted.' }), setModel: () => undefined, forgetExchanges: async () => undefined }) as unknown as PersonalAssistant })
}

async function setup() {
  const store = createMemoryArticleStore()
  const s = await open(store)
  const keep = await s.service.create('Keep me', '# Keep me\n\nThe kept text.')
  const drop = await s.service.create('Drop me', '# Drop me\n\nThe dropped text.')
  await s.port.setActive(drop)
  await store.setSetting(CHAT_LINES_KEY, [
    { id: 1, from: 'you', text: 'about the dropped one', articleId: drop },
    { id: 2, from: 'you', text: 'about the kept one', articleId: keep },
  ])
  render(<WriteApp services={s} />)
  await waitFor(() => expect(box().value).toContain('dropped text'))
  /** What the other tab does: the record, and the chat lines about it, go from storage. */
  const deleteElsewhere = async (): Promise<void> => {
    await store.remove(drop)
    await store.setSetting(CHAT_LINES_KEY, [{ id: 2, from: 'you', text: 'about the kept one', articleId: keep }])
  }
  return { store, s, keep, drop, deleteElsewhere }
}

const box = (): HTMLTextAreaElement => screen.getByLabelText('Article text') as HTMLTextAreaElement
const storedChat = async (store: ArticleStore): Promise<string[]> => ((await store.getSetting(CHAT_LINES_KEY)) as { text: string }[]).map((l) => l.text)
const openChat = async (): Promise<void> => userEvent.click(within(screen.getByRole('navigation', { name: 'Panels' })).getByRole('button', { name: 'Chat' }))

async function expectDropped(t: Awaited<ReturnType<typeof setup>>): Promise<void> {
  await waitFor(() => expect(box().value).toContain('kept text'))
  expect((await screen.findAllByText(/“Drop me” was deleted in another tab or window/)).length).toBeGreaterThan(0)
  await waitFor(async () => expect((await storedChat(t.store)).some((x) => x.includes('was deleted'))).toBe(true))
  expect(await storedChat(t.store)).not.toContain('about the dropped one')
  expect(await storedChat(t.store)).toContain('about the kept one')
  expect(await t.store.load(t.drop)).toBeUndefined()
  expect(readDraft(textKey(t.drop))).toBeUndefined()
  expect(Object.keys(localStorage).filter((k) => k.includes(t.drop))).toEqual([])
  expect(document.body.textContent).not.toMatch(new RegExp(`${t.drop}|No article|Check your key`, 'i'))
}

afterEach(() => { cleanup(); dropDrafts(); localStorage.clear() })

describe('an article deleted in another tab', () => {
  it('is dropped when typing here reaches the save', async () => {
    const t = await setup()
    await t.deleteElsewhere()
    await userEvent.type(box(), ' more')
    await waitFor(() => expect(box().value).toContain('kept text'), { timeout: 3000 })
    await expectDropped(t)
  })

  it('is dropped on a send, which keeps the message in the box', async () => {
    const t = await setup()
    await openChat()
    const composer = screen.getByRole('textbox', { name: /message|ask|tell/i })
    await userEvent.type(composer, 'tighten it')
    await t.deleteElsewhere()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await expectDropped(t)
    expect((composer as HTMLTextAreaElement).value).toBe('tighten it')
  })

  it('is dropped as soon as the other tab says so', async () => {
    const t = await setup()
    await t.deleteElsewhere()
    fireEvent(window, new StorageEvent('storage', { key: DELETED_SIGNAL_KEY }))
    await expectDropped(t)
  })

  it('leaves unsaved typing on another article alone', async () => {
    const t = await setup()
    localStorage.setItem(`aielia.draft:${textKey(t.keep)}`, JSON.stringify({ base: JSON.stringify('# Keep me\n\nThe kept text.'), value: '# Keep me\n\nThe kept text. Typed here.' }))
    await t.deleteElsewhere()
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(box().value).toContain('Typed here.'))
    await waitFor(async () => expect((await t.store.load(t.keep))?.markdown).toContain('Typed here.'))
  })
})
