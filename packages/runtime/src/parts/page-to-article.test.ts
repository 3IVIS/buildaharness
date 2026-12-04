import { describe, expect, it } from 'vitest'
import { pageToArticle } from './page-to-article'

describe('page to article', () => {
  it('tidies text and takes the first top-level heading as the title', () => {
    const r = pageToArticle('Intro\r\n\r\n\r\n\r\n# The Title  \nBody   \n', 'https://example.com/a')
    expect(r.title).toBe('The Title')
    expect(r.markdown).toBe('Intro\n\n# The Title\nBody\n')
  })

  it('falls back to the first short line, then the host', () => {
    expect(pageToArticle('Just a line\nmore', 'https://example.com/x').title).toBe('Just a line')
    expect(pageToArticle('', 'https://example.com/x')).toEqual({ title: 'example.com', markdown: '' })
    expect(pageToArticle('', 'not a url').title).toBe('not a url')
  })

  it('reads HTML as markdown and prefers the heading, then the page title', () => {
    const html = '<html><head><title>Page title</title></head><body><h1>Heading</h1><p>Hello world</p></body></html>'
    const r = pageToArticle(html, 'https://example.com')
    expect(r.title).toBe('Heading')
    expect(r.markdown).toContain('Hello world')
    expect(pageToArticle('<html><head><title>Only title</title></head><body><p>Text</p></body></html>', 'https://example.com').title).toBe('Only title')
  })
})
