import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryArticleStore, type PersonalAssistant } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { WriteApp } from './WriteApp'
import { assembleWriteServices, type WriteServices } from './write-services'
import { textKey } from './box-text'
import { readDraft } from '../shared-ui/drafts'

// Text typed in Write is never lost to a job that finishes, to another screen, or to a reload.
const TEXT = '# Post\n\n## Latency\n\nThe p99 was 18 ms. It is quick.\n\n## Conclusion\n\nSo p99 stays under 20 ms.\n'
afterEach(cleanup)

/** A model that answers only when let go, so a test can type while a job runs. */
function gated(replies: Record<string, unknown>) {
  let release = (): void => undefined
  const open = new Promise<void>((r) => { release = r })
  let asked = false
  const structured = async (messages: { role: string; content: string }[]): Promise<{ content: string }> => {
    const sys = messages.find((m) => m.role === 'system')!.content
    const key = Object.keys(replies).find((k) => sys.includes(k))
    if (!key) throw new Error('no scripted reply')
    asked = true
    await open
    return { content: JSON.stringify(replies[key]) }
  }
  return { llm: { callChatStructured: structured } as unknown as ILLMClient, release: () => release(), asked: () => asked }
}
async function make(llm: ILLMClient): Promise<{ s: WriteServices; store: ReturnType<typeof createMemoryArticleStore>; id: string; again: () => Promise<WriteServices> }> {
  const store = createMemoryArticleStore()
  const again = async (): Promise<WriteServices> => assembleWriteServices({ store, llm, buildAssistant: async () => ({ turn: async () => ({ reply: 'Noted.' }), setModel: () => undefined }) as unknown as PersonalAssistant })
  const s = await again()
  const id = await s.service.create('Post', TEXT)
  return { s, store, id, again }
}
const box = async (): Promise<HTMLTextAreaElement> => (await screen.findByLabelText('Article text')) as HTMLTextAreaElement
const loaded = async (): Promise<HTMLTextAreaElement> => { const b = await box(); await waitFor(() => expect(b.value).toBe(TEXT)); return b }
const type = (b: HTMLTextAreaElement, value: string): void => { fireEvent.change(b, { target: { value } }) }
const rail = (name: string): HTMLElement => within(screen.getByRole('navigation', { name: 'Panels' })).getByRole('button', { name })

describe('text typed while a job runs', () => {
  it('stays when Resolve all ends and reloads the article', async () => {
    const model = gated({ 'You propose edits to an article': { suggestions: [] } })
    const { s, id } = await make(model.llm)
    await s.service.addComment(id, { start: TEXT.indexOf('It is'), end: TEXT.indexOf('It is') + 5 }, 'warmer')
    render(<WriteApp services={s} />)
    const b = await loaded()
    await userEvent.click(rail('Issues'))
    await userEvent.click(within(screen.getByRole('region', { name: 'Issues' })).getByRole('button', { name: 'Resolve all' }))
    await waitFor(() => expect(model.asked()).toBe(true))
    const typed = TEXT.replace('It is quick.', 'It is quick. And typed during the job.')
    type(b, typed)
    await act(async () => model.release())
    await screen.findAllByText(/done\. Nothing in the article changed/)
    await waitFor(() => expect(b.value).toBe(typed))
    await waitFor(async () => expect((await s.service.get(id)).markdown).toBe(typed), { timeout: 3000 })
  })

  it('is put together with a change the job made elsewhere in the text', async () => {
    const model = gated({
      'You read a writer\'s newest message': { intent: 'edit', links: [], scope: 'text' },
      'You propose edits to an article': { suggestions: [{ quote: 'So p99 stays under 20 ms.', replacement: 'So p99 stays under 41 ms.', reason: 'r' }] },
      'A writer is working with an assistant': { articleId: null, ops: [] },
    })
    const { s, id } = await make(model.llm)
    render(<WriteApp services={s} />)
    const b = await loaded()
    await userEvent.click(rail('Chat'))
    await userEvent.type(screen.getByLabelText('Message'), 'fix the figure{Enter}')
    await waitFor(() => expect(model.asked()).toBe(true))
    type(b, TEXT.replace('It is quick.', 'It is very quick.'))
    await act(async () => model.release())
    const both = TEXT.replace('It is quick.', 'It is very quick.').replace('under 20 ms', 'under 41 ms')
    await waitFor(() => expect(b.value).toBe(both), { timeout: 4000 })
    await waitFor(async () => expect((await s.service.get(id)).markdown).toBe(both), { timeout: 3000 })
  })
})

describe('text typed just before the page goes away', () => {
  it('is there after a reload within the pause, and stored', async () => {
    const { s, id, again } = await make(gated({}).llm)
    const first = render(<WriteApp services={s} />)
    const b = await loaded()
    const typed = TEXT + 'Typed last.\n'
    type(b, typed)
    // A reload: nothing pending runs any more, only what is on the device stays.
    const note = JSON.stringify(readDraft(textKey(id)))
    first.unmount()
    await new Promise((r) => setTimeout(r, 1200))
    await s.service.updateText(id, TEXT, { analyze: false })
    localStorage.setItem(`aielia.draft:${textKey(id)}`, note)
    render(<WriteApp services={await again()} />)
    await waitFor(async () => expect((await box()).value).toBe(typed))
    await waitFor(async () => expect((await s.service.get(id)).markdown).toBe(typed))
  })

  it('never takes the place of a newer stored text: both are kept', async () => {
    const { s, id, again } = await make(gated({}).llm)
    localStorage.setItem(`aielia.draft:${textKey(id)}`, JSON.stringify({ base: JSON.stringify(TEXT), value: TEXT.replace('quick', 'fast') }))
    await s.service.updateText(id, TEXT.replace('quick', 'slow'), { analyze: false })
    render(<WriteApp services={await again()} />)
    await screen.findByText(/changed the same words/)
    await waitFor(async () => expect((await s.service.get(id)).markdown).toContain('It is fast.'))
    const kept = (await s.service.get(id)).snapshots.map((x) => x.markdown)
    expect(kept.some((m) => m.includes('It is slow.'))).toBe(true)
  })
})

describe('other Write fields', () => {
  it('keeps the message being typed and the scratchpad over the screen going away', async () => {
    const { s, id, again } = await make(gated({}).llm)
    const first = render(<WriteApp services={s} />)
    await loaded()
    await userEvent.click(rail('Chat'))
    await userEvent.type(screen.getByLabelText('Message'), 'half a message')
    await userEvent.click(rail('Ideas'))
    fireEvent.change(screen.getByLabelText('Scratchpad'), { target: { value: 'an idea' } })
    first.unmount()
    await waitFor(async () => expect((await s.service.get(id)).meta.scratchpad).toBe('an idea'))
    render(<WriteApp services={await again()} />)
    await loaded()
    expect(screen.getByLabelText('Message')).toHaveValue('half a message')
  })
})
