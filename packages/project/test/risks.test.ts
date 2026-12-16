// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { whatCouldGoWrong } from '../src/index.js'
import { loadPartCatalogue } from '../node/index.js'

const DESIGN = JSON.parse(readFileSync(join(resolve(import.meta.dirname, '../../..'), 'packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8'))

describe('what could go wrong', () => {
  it('lists each part-using step with its effect, approval and failure, read from the part descriptions', () => {
    const risks = whatCouldGoWrong(DESIGN, loadPartCatalogue())
    expect(risks.length).toBeGreaterThan(3)
    const steps = risks.map((r) => `${r.action}.${r.step}`)
    expect(new Set(steps).size).toBe(steps.length)
    // the judging step keeps records (a change that can be put back) and brings no approval of its own: it is marked, not hidden
    const judge = risks.find((r) => r.part === 'parts.judge_batch')!
    expect(judge).toMatchObject({ effect: 'reversible', approval: 'none', unguarded: true })
    // reading documents changes nothing
    expect(risks.filter((r) => r.part === 'parts.documents').every((r) => r.effect === 'read' && !r.unguarded)).toBe(true)
    // the file move and its undo are decisions that wait for the person's answer
    const decisions = risks.filter((r) => r.kind === 'decision')
    expect(decisions.map((r) => r.action).sort()).toEqual(['move', 'undo'])
    expect(decisions.every((r) => r.approval === 'built_in' && !r.unguarded && r.effect !== 'none')).toBe(true)
    // a step that calls a model says so
    expect(risks.some((r) => r.modelCalls !== '0')).toBe(true)
  })

  it('marks a changing step with no approval as unguarded', () => {
    const catalogue = { parts: [{ id: 'parts.x', effects: { level: 'irreversible', storage: ['a file'] }, approval: 'none', modelCalls: '0', failure: { description: 'it fails loudly' } }] } as never
    const design = { actions: { go: { flow: { nodes: [{ id: 's1', type: 'registered_node', node_id: 'parts.x' }] } } } }
    expect(whatCouldGoWrong(design, catalogue)).toEqual([expect.objectContaining({ action: 'go', step: 's1', unguarded: true, where: ['a file'], failure: 'it fails loudly' })])
  })
})
