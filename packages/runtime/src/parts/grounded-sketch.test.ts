import { describe, expect, it, vi } from 'vitest'
import { runGroundedSketch } from './grounded-sketch'

const base = (over = {}) => ({
  describeFinding: (f: { tool: string; content: string }) => `[${f.tool}] ${f.content}`,
  sketch: vi.fn(async (_r: string, _g: string | undefined) => ({ text: 'plan' }) as { text: string } | null),
  onSketched: vi.fn(),
  replyFor: (s: { text: string }) => `ok:${s.text}`,
  replyWhenNone: 'none',
  ...over,
})

describe('grounded sketch', () => {
  it('sketches from the conversation alone without an investigation', async () => {
    const p = base()
    expect(await runGroundedSketch('r', p)).toBe('ok:plan')
    expect(p.sketch).toHaveBeenCalledWith('r', undefined)
    expect(p.onSketched).toHaveBeenCalledWith('r')
  })
  it('joins the findings as the grounding', async () => {
    const p = base({ investigate: async () => [{ tool: 'a', content: 'x' }, { tool: 'b', content: 'y' }] })
    await runGroundedSketch('r', p)
    expect(p.sketch).toHaveBeenCalledWith('r', '[a] x\n\n[b] y')
  })
  it('gives no grounding for no findings, and the none reply for no sketch', async () => {
    const p = base({ investigate: async () => [], sketch: vi.fn(async () => null) })
    expect(await runGroundedSketch('r', p)).toBe('none')
    expect(p.sketch).toHaveBeenCalledWith('r', undefined)
    expect(p.onSketched).toHaveBeenCalled()
  })
})
