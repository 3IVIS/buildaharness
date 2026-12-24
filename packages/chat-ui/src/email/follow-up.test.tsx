import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox } from './sample-mode'

afterEach(() => localStorage.clear())

describe('waiting for a reply', () => {
  it('brings unanswered sent mail back in To do, drafts a follow-up without sending, and takes it off on request', async () => {
    const sample = await createSampleMailbox()
    render(<SampleMailboxView sample={sample} onConnect={() => undefined} />)
    fireEvent.click(screen.getAllByRole('button', { name: /^To do/, hidden: true })[0]!)
    const drafts = await screen.findAllByRole('button', { name: /^Draft a follow-up:/, hidden: true })
    expect(drafts.length).toBeGreaterThan(0)
    fireEvent.click(drafts[0]!)
    const body = await screen.findByRole('textbox', { name: 'Reply text', hidden: true })
    expect((body as HTMLTextAreaElement).value).toContain('wanted to check')
    const sent = (await sample.loadFolder!(sample.folders.find((f) => f.kind === 'sent')!.id)).length
    const before = screen.getAllByRole('button', { name: /^No reply needed:/, hidden: true }).length
    fireEvent.click(screen.getAllByRole('button', { name: /^No reply needed:/, hidden: true })[0]!)
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /^No reply needed:/, hidden: true })).toHaveLength(before - 1))
    expect((await sample.loadFolder!(sample.folders.find((f) => f.kind === 'sent')!.id))).toHaveLength(sent)
    // Off: nothing is brought back.
    fireEvent.click(screen.getAllByRole('button', { name: /^To do/, hidden: true })[0]!)
    if (!screen.queryByRole('combobox', { name: 'Bring back unanswered mail after', hidden: true })) fireEvent.click(screen.getAllByRole('button', { name: /^To do/, hidden: true })[0]!)
    fireEvent.change(screen.getByRole('combobox', { name: 'Bring back unanswered mail after', hidden: true }), { target: { value: 'off' } })
    expect(screen.queryAllByRole('button', { name: /^Draft a follow-up:/, hidden: true })).toHaveLength(0)
  })
})
