import { describe, expect, it } from 'vitest'
import { htmlToMarkdown } from './web-html'

describe('tables and numbered lists', () => {
  it('keeps a table of data as a table, as a Word file gives it', () => {
    const html = '<p>Before</p><table><tr><td><p>Item</p></td><td><p>Cost</p></td></tr><tr><td><p><b>Rent</b></p></td><td><p>1200</p></td></tr></table><p>After</p>'
    expect(htmlToMarkdown(html)).toBe('Before\n\n| Item | Cost |\n| --- | --- |\n| **Rent** | 1200 |\n\nAfter\n')
  })
  it('reads a layout table as its text', () => {
    expect(htmlToMarkdown('<table><tr><td><p>Only column</p></td></tr></table>')).toBe('Only column\n')
  })
  it('numbers a numbered list and dashes the others', () => {
    expect(htmlToMarkdown('<ol><li>First</li><li>Second</li></ol><ul><li>Dot</li></ul>')).toBe('1. First\n2. Second\n\n- Dot\n')
    expect(htmlToMarkdown('<ol start="4"><li><p>Four</p></li><li><p>Five</p></li></ol>')).toBe('4. Four\n5. Five\n')
  })
})
