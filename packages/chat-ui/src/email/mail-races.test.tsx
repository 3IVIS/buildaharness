import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox } from './sample-mode'
import { forgetKept } from './kept'

afterEach(() => { cleanup(); localStorage.clear(); forgetKept(); vi.restoreAllMocks() })

describe('a mailbox that cannot read a folder', () => {
  it('says so instead of showing it as empty', async () => {
    const sample = await createSampleMailbox()
    sample.loadFolder = async () => { throw new Error('the server hung up') }
    render(<SampleMailboxView sample={sample} onConnect={() => undefined} />)
    expect((await screen.findByRole('alert')).textContent).toContain('the server hung up')
  })
})
