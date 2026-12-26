import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CUT_SHORT } from '../shared-ui/useChatColumn'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox, type SampleMailbox } from './sample-mode'
import { forgetKept } from './kept'

afterEach(() => { cleanup(); localStorage.clear(); forgetKept() })

describe('Email: a page closed while a question is being answered', () => {
  it('says so on the next visit, and a chip leaves what was typed in the box', async () => {
    let fail: (e: Error) => void = () => undefined
    const mailbox: SampleMailbox = { ...(await createSampleMailbox()), ask: () => new Promise((_r, reject) => { fail = reject }) }
    render(<SampleMailboxView sample={mailbox} onConnect={() => undefined} />)
    const box = screen.getByRole('textbox', { name: 'Ask Aielia' }) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'my half-written question' } })
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Find the receipts' })))
    expect(box.value).toBe('my half-written question')
    window.dispatchEvent(new Event('pagehide'))
    await act(async () => fail(new TypeError('Failed to fetch')))
    cleanup()
    forgetKept()
    window.dispatchEvent(new Event('pageshow'))
    render(<SampleMailboxView sample={mailbox} onConnect={() => undefined} />)
    expect(await screen.findByText(CUT_SHORT)).toBeTruthy()
  })
})
