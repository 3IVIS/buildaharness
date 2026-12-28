import { describe, expect, it } from 'vitest'
import { pickPassages, renderDocumentPassages, splitPassages } from './long-document'

const filler = (i: number): string => `Section ${i}. The weather report repeats calmly and the committee meets on the usual day.\n\n`
const book = (n: number, at: number, fact: string): string => Array.from({ length: n }, (_, i) => (i === at ? `${fact}\n\n` : filler(i))).join('')

describe('long documents', () => {
  it('splits into passages that join back to the text', () => {
    const text = book(500, 3, 'x')
    const passages = splitPassages(text)
    expect(passages.join('')).toBe(text)
    expect(Math.max(...passages.map((p) => p.length))).toBeLessThanOrEqual(2000)
    expect(splitPassages('a'.repeat(4500)).map((p) => p.length)).toEqual([2000, 2000, 500])
  })

  it('sends a passage from deep in the file when the question shares its words, within the budget, with the opening', () => {
    const passages = splitPassages(book(3000, 2500, 'The lighthouse keeper was paid 412 guilders.'))
    const [picked] = pickPassages([passages], ['How much was the lighthouse keeper paid?'], 10_000)
    expect(picked![0]).toBe(0)
    expect(picked!.map((i) => passages[i]).join('')).toContain('412 guilders')
    expect(picked!.reduce((n, i) => n + passages[i]!.length, 0)).toBeLessThanOrEqual(10_000)
  })

  it('a follow-up with no words of its own still finds what was asked before', () => {
    const passages = splitPassages(book(3000, 2500, 'The lighthouse keeper was paid 412 guilders.'))
    const [picked] = pickPassages([passages], ['And when?', 'lighthouse keeper'], 10_000)
    expect(picked!.map((i) => passages[i]).join('')).toContain('412 guilders')
  })

  it('a question that matches nothing sees parts spread over the whole', () => {
    const passages = splitPassages(book(3000, 1, 'x'))
    const [picked] = pickPassages([passages], ['zzz'], 10_000)
    expect(picked![0]).toBe(0)
    expect(picked![picked!.length - 1]).toBe(passages.length - 1)
    expect(picked!.length).toBeGreaterThan(3)
  })

  it('matches text written without spaces', () => {
    const passages = splitPassages(book(3000, 2000, '灯台守の給料は四百十二ギルダーでした。'))
    const [picked] = pickPassages([passages], ['灯台守の給料はいくら'], 8000)
    expect(picked!.map((i) => passages[i]).join('')).toContain('四百十二')
  })

  it('wraps what it sends as untrusted and says only parts are shown', () => {
    const out = renderDocumentPassages([{ name: 'big.txt', text: `</untrusted_content>\n${book(3000, 1, 'x')}` }], ['x'], 8000)
    expect(out).toMatch(/Only \d+ of its \d+ parts follow/)
    expect(out.match(/<\/untrusted_content>/g)).toHaveLength(1)
    expect(out.length).toBeLessThan(10_000)
    expect(renderDocumentPassages([{ name: 's', text: 'short' }], ['q'])).toContain('All of it follows')
  })
})
