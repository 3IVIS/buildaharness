import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out, so these hold the rules of write.css that a narrow or dark screen depends on (checked by eye in Chromium).
const css = readFileSync(resolve(__dirname, 'write.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rules = (selector: string): string => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1]!.split(',').some((s) => s.trim() === selector)).map((m) => m[2]!).join(';')

describe('the article page stylesheet', () => {
  it('opens the header menus of a phone against the header, not their button, so they stay on the screen', () => {
    expect(rules('.write--doc > .write__bar')).toMatch(/position: relative/)
    expect(rules('.write--doc .write__bar .write__export')).toMatch(/position: static/)
    expect(rules('.write--doc .write__bar .write__export > .write__menu')).toMatch(/min-width: 0/)
  })

  it('never cuts a claim in the issues list to one line', () => {
    expect(rules('.write .write__linkline')).not.toMatch(/nowrap|ellipsis/)
  })

  it('draws the article box with the control border, which can be seen in the dark', () => {
    expect(rules('.write__editor textarea')).toMatch(/border-color: var\(--border-control\)/)
  })
})
