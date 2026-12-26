import { describe, expect, it } from 'vitest'
import { readMailFile, splitMbox } from './mail-file'

const eml = 'From: Ann <ann@example.com>\r\nTo: bo@example.com\r\nSubject: Lunch\r\nDate: Mon, 5 Jan 2026 10:00:00 +0000\r\n\r\nSee you at noon.\r\n'

describe('mail from a file', () => {
  it('reads one .eml message', () => {
    const { messages, dropped } = readMailFile('a.eml', eml)
    expect(dropped).toBe(0)
    expect(messages).toMatchObject([{ subject: 'Lunch', from: { name: 'Ann', address: 'ann@example.com' }, textBody: expect.stringContaining('See you at noon.') }])
  })

  it('cuts an .mbox at its From lines, puts quoted From lines back and orders by date', () => {
    const box = 'From x@y Mon Jan 5\nSubject: Second\nDate: Tue, 6 Jan 2026 10:00:00 +0000\n\n>From the start.\nFrom inside a paragraph\n\nFrom x@y Tue Jan 6\nSubject: First\nDate: Mon, 5 Jan 2026 10:00:00 +0000\n\nbody\n'
    expect(splitMbox(box)).toHaveLength(2)
    const { messages } = readMailFile('a.mbox', box)
    expect(messages.map((m) => m.subject)).toEqual(['First', 'Second'])
    expect(messages[1]!.textBody).toContain('From the start.')
    expect(messages[1]!.textBody).toContain('From inside a paragraph')
  })

  it('gives nothing for a file that is not mail', () => {
    expect(readMailFile('a.eml', 'just some words').messages).toEqual([])
  })
})
