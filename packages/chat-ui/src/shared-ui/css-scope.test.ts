import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  ])('%s restyles the shared parts only under its own screen', (file, own) => {
    expect(selectors(file).filter((s) => SHARED.test(s) && !own.test(s))).toEqual([])
  })
})
