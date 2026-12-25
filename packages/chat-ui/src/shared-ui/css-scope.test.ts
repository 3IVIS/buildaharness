import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// A screen's stylesheet stays loaded after the screen is left (the desktop app loads them into one page), so it may only restyle the shared
// frame and its parts under a class of its own screen.
const selectors = (file: string): string[] => [...readFileSync(resolve(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)]
  .map((m) => m[1]!.trim()).filter((s) => !s.startsWith('@'))
  .flatMap((s) => s.split(/,(?![^()]*\))/).map((one) => one.trim()))
const SHARED = /\.write(__|--|-host)|^(html|body)\b/

describe('a screen\'s stylesheet', () => {
  it.each([
    ['email/email.css', /\.(email|achat|mail|local-setup|new-senders|probably-spam)/],
    ['email/workbench.css', /\.(email|achat|mail|wb|fr)/],
    ['email/local-setup.css', /\.(email|local-setup)/],
    ['planner/plan.css', /\.(plan|outline|timeline|details|graph|routines)/],
    ['routines/routines.css', /\.(routine|schedule|runs|waiting)/],
  ])('%s restyles the shared parts only under its own screen', (file, own) => {
    expect(selectors(file).filter((s) => SHARED.test(s) && !own.test(s))).toEqual([])
  })
})

// Which rule wins must not depend on which stylesheet a build happens to load first: every file names the same two layers, the shared one
// below the screens' one, before its first rule.
describe('every stylesheet', () => {
  const src = resolve(__dirname, '..')
  const all = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : []))

  it.each(all(src).map((p) => relative(src, p)))('%s declares the layer order and keeps its rules inside the layers', (file) => {
    const css = readFileSync(resolve(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim()
    expect(css.startsWith('@layer shared, app;')).toBe(true)
    // What is left outside the layer blocks: only the order itself and imports.
    let depth = 0
    let outside = ''
    for (const piece of css.split(/([{}])/)) {
      if (piece === '{') depth++
      else if (piece === '}') depth--
      else if (depth === 0) outside += piece
    }
    expect(outside.replace(/@layer shared, app;|@layer (shared|app)\b|@import '[^']+';/g, '').trim()).toBe('')
  })
})
