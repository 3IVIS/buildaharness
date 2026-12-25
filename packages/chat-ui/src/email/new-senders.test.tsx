import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'

afterEach(() => localStorage.clear())

const inFolder = async (s: SampleMailbox, kind: string): Promise<string[]> => (await s.loadFolder!(s.folders.find((f) => f.kind === kind)!.id)).map((m) => m.from.address)

describe('new senders', () => {
  it('suggests, changes nothing until the person decides, and a block can be undone', async () => {
    const sample = await createSampleMailbox()
    const spam = sample.spam[0]!.sender
    render(<SampleMailboxView sample={sample} onConnect={() => undefined} />)
    fireEvent.click(await waitFor(() => { const h = document.querySelector<HTMLElement>('.new-senders > summary'); expect(h).not.toBeNull(); return h! }))
    const block = await screen.findByRole('button', { name: `Block and move to Junk: ${spam}`, hidden: true })
    expect(document.querySelector('.new-senders')!.textContent).toContain('Aielia suggests blocking')
    expect(await inFolder(sample, 'inbox')).toContain(spam)
    fireEvent.click(block)
    await waitFor(async () => expect(await inFolder(sample, 'junk')).toContain(spam))
    expect(screen.getByRole('list', { name: 'Blocked senders', hidden: true }).textContent).toContain(spam)
    // One way back, not one in the group and another under the list.
    expect(screen.getAllByRole('button', { name: 'Undo', hidden: true })).toHaveLength(1)
    fireEvent.click(await waitFor(() => { const b = document.querySelector<HTMLButtonElement>('.mail-done .phone-confirm button'); expect(b).not.toBeNull(); return b! }))
    await waitFor(async () => expect(await inFolder(sample, 'inbox')).toContain(spam))
  })
})
