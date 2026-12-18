import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { check, contrast, luminance } from './check-contrast.mjs'

describe('Studio text contrast', () => {
  it('computes known contrast ratios', () => {
    expect(contrast(luminance(1, 0, 0), luminance(0, 0, 0))).toBeCloseTo(21, 0)
    expect(contrast(luminance(0.5, 0, 0), luminance(0.5, 0, 0))).toBeCloseTo(1, 5)
  })

  it('every text and background pair the stylesheet uses is at least 4.5:1', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/studio/studio.css'), 'utf8')
    const failing = check(css).filter((r) => !r.ok).map((r) => `${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)}`)
    expect(failing).toEqual([])
  })

  it('notices a muted colour that is too light', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/studio/studio.css'), 'utf8').replace(/--st-ink3: oklch\([^)]*\)/, '--st-ink3: oklch(.7 .018 270)')
    expect(check(css).some((r) => !r.ok && r.fg === 'ink3')).toBe(true)
  })
})
