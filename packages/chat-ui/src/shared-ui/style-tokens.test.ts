import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Colours and type sizes come from the tokens (tokens.css) and the palette (the custom properties of index.css), so both themes and
// every screen stay alike. A raw hex colour or a px font size in an ordinary property fails here.
const SRC = resolve(__dirname, '..')

/** Not yet tidied: a whole file, or one value in a file. Remove an entry when its file is cleaned up; do not add to it. */
const ALLOWED: { file: string; value?: RegExp; why: string }[] = [
  { file: 'email/', why: 'the Email screen’s own stylesheets: paper-white mail body and fallbacks' },
  { file: 'shared-ui/print-document.css', why: 'the printed page: ink on paper, the same in both themes' },
  { file: 'planner/plan.css', why: 'the Plan screen’s own stylesheet: print and graph colours' },
  { file: 'write/write.css', value: /#3b82c4|#8b5cf6|#d89a1c/, why: 'Write’s comment, suggestion and review underlines, which have no token' },
  { file: 'shared-ui/styles/chat.css', value: /var\(--surface, #fff\)/, why: 'fallbacks in the working state of the composer' },
]

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? cssFiles(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : []))
}

const files = cssFiles(SRC).map((path) => ({ file: relative(SRC, path), css: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }))

describe('the stylesheets', () => {
  it('use tokens for colours and font sizes', () => {
    const offenders: string[] = []
    for (const { file, css } of files) {
      if (file === 'shared-ui/tokens.css') continue
      // A declaration is a property at the start of a block or after a semicolon; custom properties (the palette) start with "--".
      for (const [, property, value] of css.matchAll(/(?<=[{;]\s*)([a-z][a-z-]*)\s*:\s*([^;{}]+)/g)) {
        const hex = /#[0-9a-fA-F]{3,8}\b/.test(value!)
        const px = (property === 'font' || property === 'font-size') && /\d(px|pt)\b/.test(value!.split('/')[0]!)
        if (!hex && !px) continue
        if (ALLOWED.some((a) => file.startsWith(a.file) && (!a.value || a.value.test(value!)))) continue
        offenders.push(`${file}: ${property}: ${value!.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('keep touch targets at the control height (44px), not below it', () => {
    const offenders: string[] = []
    for (const { file, css } of files) {
      // The Email and Plan screens' own stylesheets are not tidied yet.
      if (file.startsWith('email/') || file === 'planner/plan.css') continue
      for (const block of css.matchAll(/@media \(pointer: coarse\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
        for (const [found, px] of block[1]!.matchAll(/min-(?:height|width):\s*(\d+)px/g)) if (Number(px) < 44) offenders.push(`${file}: ${found}`)
      }
    }
    expect(offenders).toEqual([])
  })
})
