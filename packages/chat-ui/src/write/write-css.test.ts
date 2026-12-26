import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out, so these hold the rules of write.css and the shared stylesheets that a narrow or dark screen depends on (checked by eye in Chromium).
const css = readFileSync(resolve(__dirname, 'write.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const sheet = (path: string): string => readFileSync(resolve(__dirname, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rules = (selector: string, from: string = css): string => [...from.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1]!.split(',').some((s) => s.trim() === selector)).map((m) => m[2]!).join(';')

describe('the article page stylesheet', () => {
  it('opens the header menus of a phone against the header, not their button, so they stay on the screen', () => {
    expect(rules('.write--doc > .write__bar')).toMatch(/position: relative/)
    expect(rules('.write--doc .write__bar .write__export')).toMatch(/position: static/)
    expect(rules('.write--doc .write__bar .write__export > .write__menu')).toMatch(/min-width: 0/)
  })

  it('wraps a long unbroken name inside a dialog, and scrolls a dialog taller than the window', () => {
    const panels = sheet('../shared-ui/styles/panels.css')
    expect(rules('.write__dialog', panels)).toMatch(/overflow-wrap: anywhere/)
    expect(rules('.write__dialog', panels)).toMatch(/max-height: 100%; overflow-y: auto/)
  })

  it('never cuts a claim in the issues list to one line', () => {
    expect(rules('.write .write__linkline')).not.toMatch(/nowrap|ellipsis/)
  })

  it('lets the article switcher give way so the header of a tablet stays one row', () => {
    expect(rules('.write--doc .write__bar .write__switcher')).toMatch(/flex: 1 1 120px/)
  })

  it('keeps Save and Cancel of a settings screen in a side panel in view', () => {
    const chat = sheet('../index.css')
    expect(rules('.write--shell .write__panel .settings', chat)).toMatch(/height: auto/)
    expect(rules('.write--shell .write__panel .settings__footer', chat)).toMatch(/position: sticky/)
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

describe('rules a later block must not undo', () => {
  /** What an element ends up with from the plain rules for `selector` outside any media query: the last one wins. */
  const last = (sheet: string, selector: string, property: string): string | undefined => {
    const plain = sheet.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').some((s) => s.trim() === selector))
      .flatMap((m) => [...m[2]!.matchAll(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`, 'g'))].map((v) => v[1]!.trim())).at(-1)
  }

  it('keeps the 44px icon buttons of a narrow window after the rule that sets their usual size', () => {
    const controls = sheet('../shared-ui/styles/controls.css')
    const narrow = controls.search(/@media \(max-width: 959px\) \{\s*\.write \.write__iconbtn \{ min-width: 44px/)
    expect(controls.indexOf('.write .write__iconbtn { display: inline-flex')).toBeGreaterThan(-1)
    expect(narrow).toBeGreaterThan(controls.lastIndexOf('.write .write__iconbtn { display: inline-flex'))
  })

  it('keeps the chat\'s project select small and muted', () => {
    const index = readFileSync(resolve(__dirname, '../index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(last(index, '.app__chat-project', 'font-size')).toBe('var(--fs-xs)')
    expect(last(index, '.app__chat-project', 'color')).toBe('var(--muted)')
  })
})

describe('the narrow screens', () => {
  it('fits all eight tabs of a 360px phone in the bottom bar', () => {
    const frame = sheet('../shared-ui/styles/frame.css')
    expect(rules('.write__rail', frame)).toMatch(/gap: 0/)
    expect(rules('.write__rail button', frame)).toMatch(/min-width: 0/)
  })

  it('gives the article’s name room in a narrow phone’s header', () => {
    expect(rules('.write--doc .write__export-word')).toMatch(/display: none/)
  })

  it('takes a reply with code or a table to the column’s width, and keeps the chat’s name on one line', () => {
    const chat = sheet('../index.css')
    expect(chat).toMatch(/:has\(\.md pre, \.md table\) \{ width: 100%/)
    expect(rules('.app__chat .write__chathead h2', chat)).toMatch(/white-space: nowrap/)
  })
})
