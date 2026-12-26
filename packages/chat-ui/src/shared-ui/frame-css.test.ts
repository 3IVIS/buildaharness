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

  it('keeps the chat’s resize handle under a panel that floats over the content', () => {
    const frame = readFileSync(resolve(dir, 'frame.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const z = (rule: RegExp): number => Number(rule.exec(frame)?.[1])
    const panel = z(/\.write__panel \{[^}]*position: absolute[^}]*z-index: (\d+)/)
    const handle = z(/\.write__split--chat \{ right:[^}]*z-index: (\d+)/)
    expect(handle).toBeLessThan(panel)
  })

  it('lets Plan’s chat be scrolled on a short, wide screen, so Send can be reached on a phone held sideways', () => {
    const plan = readFileSync(resolve(__dirname, '../planner/plan.css'), 'utf8')
    const short = plan.slice(plan.indexOf('@media (min-width: 640px) and (max-height: 500px)'))
    expect(plan).toContain('@media (min-width: 640px) and (max-height: 500px)')
    expect(short.slice(0, 800)).toMatch(/\.write__pane--chat \{ overflow-y: auto; \}/)
  })

  it('keeps every chat’s conversation readable on a short screen, over a screen’s own min-height: 0, and lets the column scroll', () => {
    const chat = readFileSync(resolve(dir, 'chat.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const short = chat.slice(chat.indexOf('@media (max-height: 500px)'))
    expect(short).toMatch(/^@media \(max-height: 500px\) \{\s*\.write__chat \{ min-height: 8rem !important; \}/)
    expect(short.slice(0, 300)).toMatch(/:has\(> \.write__chat\) \{ overflow-y: auto !important; \}/)
  })
})

describe('saved pane widths on a narrower window', () => {
  it('are capped together where they are drawn, so the main pane keeps about 360px', () => {
    const frame = readFileSync(resolve(dir, 'frame.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(frame).toContain('grid-template-columns: 76px var(--panel-fit) minmax(0, 1fr) var(--chat-fit)')
    expect(frame).toContain('--chat-fit: min(var(--chat-w), max(260px, 100vw - 76px - 360px - var(--panel-fit)))')
    expect(frame).toContain('grid-template-columns: 76px minmax(0, 1fr) var(--chat-fit)')
  })
})
