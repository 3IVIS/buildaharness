#!/usr/bin/env node
/**
 * Checks the Studio's colour tokens for text contrast (WCAG 2.x: 4.5:1 for normal text). It reads the `--st-*` oklch tokens from
 * src/studio/studio.css and checks the pairs the stylesheet actually puts together (text colour on its background). No dependencies.
 *   node scripts/check-contrast.mjs
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** oklch(L C H) → linear sRGB → relative luminance (WCAG). */
export function luminance(l, c, hDeg) {
  const h = (hDeg * Math.PI) / 180
  const a = c * Math.cos(h)
  const b = c * Math.sin(h)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_, -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_, -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_]
  const [r, g, bl] = lin.map((v) => Math.min(1, Math.max(0, v)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl
}
export const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

export function readTokens(css) {
  const tokens = {}
  for (const m of css.matchAll(/--st-([a-z0-9-]+):\s*oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/[^)]*)?\)/g)) tokens[m[1]] = luminance(Number(m[2]), Number(m[3]), Number(m[4]))
  return tokens
}

/** Text on background, as the stylesheet pairs them. `white` is the button text. */
export const PAIRS = [
  ['ink', 'bg'], ['ink', 'paper'], ['ink2', 'bg'], ['ink2', 'paper'], ['ink2', 'bg2'], ['ink3', 'bg'], ['ink3', 'paper'], ['ink3', 'bg2'],
  ['accent-ink', 'accent-tint'], ['accent-ink', 'paper'], ['accent-ink', 'bg'], ['green', 'green-tint'], ['red', 'red-tint'], ['red', 'paper'], ['amber', 'amber-tint'], ['amber', 'paper'],
  ['white', 'ink'], ['ink2', 'amber-tint'], ['ink', 'amber-tint'],
]

export function check(css, minimum = 4.5) {
  const t = { ...readTokens(css), white: 1 }
  return PAIRS.map(([fg, bg]) => ({ fg, bg, ratio: contrast(t[fg], t[bg]) })).map((r) => ({ ...r, ok: r.ratio >= minimum }))
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const css = readFileSync(resolve(import.meta.dirname, '../src/studio/studio.css'), 'utf8')
  const rows = check(css)
  for (const r of rows) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)}:1`)
  process.exit(rows.every((r) => r.ok) ? 0 : 1)
}
