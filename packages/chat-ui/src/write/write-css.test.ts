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

  it('lets the article switcher give way so the header of a tablet stays one row', () => {
    expect(rules('.write--doc .write__bar .write__switcher')).toMatch(/flex: 1 1 120px/)
  })

  it('keeps Save and Cancel of a settings screen in a side panel in view', () => {
    expect(rules('.write--shell .write__panel .settings')).toMatch(/height: auto/)
    expect(rules('.write--shell .write__panel .settings__footer')).toMatch(/position: sticky/)
  })

  it('draws the article box with the control border, which can be seen in the dark', () => {
    expect(rules('.write__editor textarea')).toMatch(/border-color: var\(--border-control\)/)
  })
})

describe('phone and touch sizes', () => {
  const other = (path: string): string => readFileSync(resolve(__dirname, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

  it('gives a long model name room in the chat composer rather than cutting it', () => {
    expect(other('../index.css')).toMatch(/\.write__model input \{ field-sizing: content;/)
    expect(other('../index.css')).not.toMatch(/\.app__composer-bar \{ flex-wrap: nowrap/)
  })

  it('clamps the name of a graph box on its text, and makes the working days box a finger wide', () => {
    const plan = other('../planner/plan.css')
    expect(plan).toMatch(/\.graph__label \{[^}]*line-clamp: 2/)
    expect(plan).not.toMatch(/\.graph__name \{[^}]*line-clamp/)
    expect(plan).toMatch(/input\.outline__days \{[^}]*min-width: var\(--control-h\)/)
  })
})
