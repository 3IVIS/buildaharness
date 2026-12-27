import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react'
import { createMemoryArticleStore, type ArticleStore, type PersonalAssistant } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { CHAT_LINES_KEY, WriteApp } from './WriteApp'
import { dropDrafts } from '../shared-ui/drafts'
import { assembleWriteServices } from './write-services'

afterEach(() => { cleanup(); dropDrafts(); localStorage.clear(); vi.restoreAllMocks() })

async function services(store: ArticleStore) {
  const llm = { callChatStructured: async () => ({ content: JSON.stringify({ intent: 'answer' }) }) } as unknown as ILLMClient
  const s = await assembleWriteServices({ store, llm, buildAssistant: async () => ({ turn: async () => ({ status: 'ok', reply: 'Noted.' }), setModel: () => undefined }) as unknown as PersonalAssistant })
  await s.service.create('One', '# One\n\nSome text.')
  return s
}
const message = (): HTMLTextAreaElement => screen.getByLabelText('Message') as HTMLTextAreaElement
const storedChat = async (store: ArticleStore): Promise<string[]> => (((await store.getSetting(CHAT_LINES_KEY)) ?? []) as { text: string }[]).map((l) => l.text)

describe('the Write chat', () => {
  it('sends a message once when Enter is pressed twice before the screen is busy', async () => {
    const store = createMemoryArticleStore()
    render(<WriteApp services={await services(store)} />)
    await waitFor(() => expect((screen.getByLabelText('Article text') as HTMLTextAreaElement).value).toContain('Some text'))
    fireEvent.change(message(), { target: { value: 'what is this?' } })
    act(() => {
      fireEvent.keyDown(message(), { key: 'Enter' })
      fireEvent.keyDown(message(), { key: 'Enter' })
    })
    await waitFor(async () => expect(await storedChat(store)).toContain('Noted.'))
    expect((await storedChat(store)).filter((t) => t === 'what is this?')).toHaveLength(1)
  })

  it('does not write over the stored chat when it could not be read', async () => {
    const store = createMemoryArticleStore()
    const s = await services(store)
    await store.setSetting(CHAT_LINES_KEY, [{ id: 1, from: 'you', text: 'from last week' }])
    const read = s.store.getSetting.bind(s.store)
    vi.spyOn(s.store, 'getSetting').mockImplementation((key) => (key === CHAT_LINES_KEY ? Promise.reject(new Error('busy database')) : read(key)))
    render(<WriteApp services={s} />)
    await screen.findByText(/could not be read from storage/)
    fireEvent.change(message(), { target: { value: 'hello' } })
    fireEvent.keyDown(message(), { key: 'Enter' })
    await screen.findByText('Noted.')
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    vi.restoreAllMocks()
    expect(await storedChat(store)).toEqual(['from last week'])
  })
})
