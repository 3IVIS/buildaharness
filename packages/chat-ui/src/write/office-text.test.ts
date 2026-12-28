import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { officeText } from './office-text'

// The fixtures were saved by LibreOffice from a short brief and a two-slide deck.
const file = (name: string): ArrayBuffer => new Uint8Array(readFileSync(resolve(__dirname, 'fixtures', name))).buffer

describe('officeText', () => {
  it('reads an old Word file: paragraphs, list items, table cells and characters beyond Latin-1', async () => {
    const text = await officeText(file('brief.doc'), 'doc')
    expect(text).toContain('Project brief')
    expect(text).toContain('Budget: €12,000 for the café corner — 会議室.')
    expect(text).toContain('Sign the lease\nBook the movers')
    expect(text).toMatch(/Cabling\t900/)
  })
  it.each(['pptx', 'ppt'] as const)('reads a .%s deck slide by slide, in order', async (format) => {
    const text = await officeText(file(`deck.${format}`), format)
    expect(text).toContain('Slide 1')
    expect(text.indexOf('Office move')).toBeLessThan(text.indexOf('Next steps'))
    expect(text).toContain('Budget €12,000 — café')
    expect(text).toContain('会議室 cabling')
    expect(text.indexOf('Slide 2')).toBeLessThan(text.indexOf('Book the movers'))
    expect(text).not.toContain('Click to')
  })
  it('gives a .pptx deck its speaker notes', async () => {
    expect(await officeText(file('deck.pptx'), 'pptx')).toContain('Notes: Say the date twice')
  })
  it('says so for a file that is not what its name claims', async () => {
    const junk = new TextEncoder().encode('not an office file at all').buffer
    for (const format of ['doc', 'ppt', 'pptx'] as const) await expect(officeText(junk, format)).rejects.toThrow(/could not be read/)
  })
})
