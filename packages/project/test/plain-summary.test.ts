// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appManifest, plainSummary } from '../src/index.js'
import { loadPartCatalogue } from '../node/index.js'

const DESIGN = join(resolve(import.meta.dirname, '../../..'), 'packages/doc-triage-reference/design/doc-triage.app.json')

describe('the plain summary', () => {
  it('says what the app can do, what it asks first, what it reads and what leaves the machine', () => {
    const m = appManifest(JSON.parse(readFileSync(DESIGN, 'utf8')), loadPartCatalogue())
    const s = plainSummary(m)
    expect(s.canDo.length).toBe(m.actions.length)
    expect(s.asksFirst.length).toBe(m.actions.filter((a) => a.decision).length)
    expect(s.asksFirst.length).toBeGreaterThan(0)
    expect(s.reads.length).toBe(m.folders.length)
    expect(s.sends[0]).toContain('model provider')
    expect(s.never.join(' ')).toContain('cap')
  })
})
