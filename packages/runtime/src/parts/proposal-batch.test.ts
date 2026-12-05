import { describe, expect, it } from 'vitest'
import { acceptFromEnd } from './proposal-batch'

interface P { id: string; span: { start: number; end: number; quote: string }; replacement: string }
const accept = (rec: { done: string[] }, text: string, id: string, ps: P[]) => {
  const p = ps.find((x) => x.id === id) as P
  if (!text.includes(p.span.quote)) return { ok: false as const }
  return { ok: true as const, meta: { done: [...rec.done, id] }, markdown: text.replace(p.span.quote, p.replacement) }
}

describe('proposal batch', () => {
  it('takes proposals from the end, reports the applied ones in text order and counts the skipped', () => {
    const ps: P[] = [
      { id: 'a', span: { start: 0, end: 1, quote: 'A' }, replacement: 'aa' },
      { id: 'b', span: { start: 4, end: 5, quote: 'B' }, replacement: 'bb' },
      { id: 'c', span: { start: 8, end: 9, quote: 'Z' }, replacement: 'zz' },
    ]
    const r = acceptFromEnd({ done: [] as string[] }, 'A   B   ', ps, (rec, text, id) => accept(rec, text, id, ps))
    expect(r.record.done).toEqual(['b', 'a'])
    expect(r.accepted.map((p) => p.id)).toEqual(['a', 'b'])
    expect(r.skipped).toBe(1)
    expect(r.text).toBe('aa   bb   ')
  })
  it('does nothing for no proposals', () => {
    expect(acceptFromEnd({ done: [] }, 'x', [], () => ({ ok: false }))).toEqual({ record: { done: [] }, text: 'x', accepted: [], skipped: 0 })
  })
})
