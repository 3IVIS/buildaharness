// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inOrder, scriptedModel } from '@buildaharness/runtime/testkit'
import { designDiff, partsForPrompt, proposeDesign } from '../src/index.js'
import { loadPartCatalogue } from '../node/index.js'

const DESIGN = JSON.parse(readFileSync(join(resolve(import.meta.dirname, '../../..'), 'packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8'))
const catalogue = loadPartCatalogue()

describe('designDiff', () => {
  it('lists what was added, removed and changed, by path', () => {
    expect(designDiff({ a: 1, b: [1, 2], c: { d: 1 } }, { a: 2, b: [1], c: { d: 1, e: 2 } })).toEqual([
      { path: 'a', kind: 'changed', before: 1, after: 2 },
      { path: 'b[1]', kind: 'removed', before: 2 },
      { path: 'c.e', kind: 'added', after: 2 },
    ])
    expect(designDiff(DESIGN, DESIGN)).toEqual([])
  })
})

describe('the architect', () => {
  it('offers the model only parts a generator can use', () => {
    const text = partsForPrompt(catalogue)
    expect(text.split('\n').length).toBeGreaterThan(5)
    expect(text).toContain('parts.')
  })

  it('carries what the model says it left out, and still accepts a bare design', async () => {
    const wrapped = scriptedModel(inOrder([JSON.stringify({ design: DESIGN, leftOut: ['Writing a summary file per note', '  ', 7] })]))
    const a = await proposeDesign({ request: 'x', client: wrapped, catalogue })
    expect(a.ok && a.leftOut).toEqual(['Writing a summary file per note'])
    const bare = await proposeDesign({ request: 'x', client: scriptedModel(inOrder([JSON.stringify(DESIGN)])), catalogue })
    expect(bare.ok && bare.leftOut).toEqual([])
  })

  it('sends the validator\'s messages back and accepts the corrected design', async () => {
    const broken = { ...DESIGN, identity: undefined }
    const model = scriptedModel(inOrder(['I would build a document sorter.', JSON.stringify(broken), JSON.stringify(DESIGN)]))
    const r = await proposeDesign({ request: 'sort my documents and ask before moving them', client: model, catalogue })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.attempts).toBe(3)
    expect(r.design.identity.id).toBe(DESIGN.identity.id)
    // the second call carried the first reply back with the problem; nothing was run
    expect(model.calls.length).toBe(3)
    expect(model.calls[1]!.user).toContain('did not pass the check')
    expect(model.calls[2]!.user).toContain('identity')
  })

  it('gives up after the allowed corrections and says what is still wrong', async () => {
    const model = scriptedModel(() => 'not a design')
    const r = await proposeDesign({ request: 'anything', client: model, catalogue, maxRepairs: 1 })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.attempts).toBe(2)
    expect(r.issues.length).toBeGreaterThan(0)
    expect(r.reply).toBe('not a design')
  })

  it('shows a change to a current design as a difference from it', async () => {
    const changed = structuredClone(DESIGN)
    changed.identity.name = 'Renamed'
    const r = await proposeDesign({ request: 'rename it', client: scriptedModel(inOrder([JSON.stringify(changed)])), catalogue, current: DESIGN })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.changes).toEqual([{ path: 'identity.name', kind: 'changed', before: DESIGN.identity.name, after: 'Renamed' }])
  })
})
