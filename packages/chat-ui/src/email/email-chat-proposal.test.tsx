import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { MailProposal } from '@buildaharness/runtime/mail'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { SampleMailboxView } from './SampleMailboxView'

beforeEach(() => localStorage.clear())

const say = (text: string): void => { fireEvent.change(screen.getByLabelText('Ask Aielia'), { target: { value: text } }); fireEvent.click(screen.getByRole('button', { name: 'Send', hidden: true })) }

async function open(): Promise<{ sample: SampleMailbox; asked: unknown[] }> {
  const sample = await createSampleMailbox()
  const asked: unknown[] = []
  const first = sample.inbox[0]!
  const proposal: MailProposal = { verb: { type: 'archive' }, label: 'Archive', messages: [{ id: first.id, accountId: first.accountId, threadId: first.threadId, subject: first.subject, from: 'sam@example.com', date: first.date }] }
  sample.ask = async (_t, context) => { asked.push(context); return { reply: 'One message would be archived.', model: 'app', ...(context?.propose === false ? {} : { proposal }) } }
  render(<SampleMailboxView sample={sample} onConnect={() => undefined} />)
  return { sample, asked }
}
const inInbox = async (s: SampleMailbox, id: string): Promise<boolean> => (await s.loadFolder!(s.folders.find((f) => f.kind === 'inbox')!.id)).some((m) => m.id === id)

describe('a change proposed in the Email chat', () => {
  it('shows one message as a preview, changes nothing until Apply, and can be undone', async () => {
    const { sample } = await open()
    const id = sample.inbox[0]!.id
    say('archive the first one')
    const card = await screen.findByRole('region', { name: 'Proposed changes', hidden: true })
    expect(card.textContent).toContain(sample.inbox[0]!.subject)
    expect(card.querySelector('.achat__from')!.textContent).toBe('sam@example.com')
    expect(card.querySelector('.achat__from wbr')).toBeTruthy()
    expect(await inInbox(sample, id)).toBe(true)
    fireEvent.click(within(card).getByRole('button', { name: 'Apply 1 change', hidden: true }))
    await waitFor(() => expect(screen.getByText(/Done: archive, 1 message/)).toBeTruthy())
    expect(await inInbox(sample, id)).toBe(false)
    fireEvent.click(document.querySelector('.achat__undo') as HTMLButtonElement)
    await waitFor(() => expect(screen.getByText(/Undone/)).toBeTruthy())
    expect(await inInbox(sample, id)).toBe(true)
  })
  it('Cancel changes nothing, and Just answer asks for no proposal', async () => {
    const { sample, asked } = await open()
    say('archive it')
    fireEvent.click(within(await screen.findByRole('region', { name: 'Proposed changes', hidden: true })).getByRole('button', { name: 'Cancel', hidden: true }))
    expect(screen.getByText(/Not applied/)).toBeTruthy()
    expect(await inInbox(sample, sample.inbox[0]!.id)).toBe(true)
    fireEvent.change(screen.getByLabelText('When I ask for a change'), { target: { value: 'answer' } })
    say('archive it again')
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(asked[1]).toMatchObject({ propose: false })
  })
})
