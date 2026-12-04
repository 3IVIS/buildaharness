import { describe, expect, it } from 'vitest'
import { yieldOfToolResult } from './tool-yield'

const PORTS = { emptySearchLiteral: 'No results.', looksLikeDeadEnd: (t: string) => t.includes('404') }

describe('tool yield', () => {
  it('treats the empty literal as a dead end for a search, even wrapped', () => {
    expect(yieldOfToolResult('web_search', '<w>No results.</w>', PORTS)).toBe('dead_end')
    expect(yieldOfToolResult('fetch_url', 'No results.', PORTS)).toBe('productive')
  })
  it('asks the marker check for the rest', () => {
    expect(yieldOfToolResult('fetch_url', 'page 404', PORTS)).toBe('dead_end')
    expect(yieldOfToolResult('fetch_url', 'a page', PORTS)).toBe('productive')
  })
})
