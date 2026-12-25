import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out, so this holds the two rules of the shared frame that screens built on AppShell depend on.
const dir = resolve(__dirname, 'styles')
const css = readdirSync(dir).map((f) => readFileSync(resolve(dir, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((s) => s.trim()))

describe('the frame stylesheets', () => {
  it('gives the element defaults no class weight on an AppShell screen, so the screen’s own classes win', () => {
    const element = /^\.write\s+(button|select|input|textarea)(?![\w.\[-])/
    expect(selectors.filter((s) => element.test(s))).toEqual([])
    expect(selectors).toContain(':where(.write--shell) button')
  })

  it('keeps the shown main pane a column there, so it can be scrolled', () => {
    expect(css).toMatch(/\.write--shell \.write__pane--text\.is-shown[^{]*\{ display: flex; \}/)
  })
})
