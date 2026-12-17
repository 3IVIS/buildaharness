// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inOrder, scriptedModel, checkCase, parseCase, type Observed } from '@buildaharness/runtime/testkit'
import { describeObserved, proposeCases, recordExpectations } from '../src/index.js'

const ref = join(resolve(import.meta.dirname, '../../..'), 'packages/doc-triage-reference')
const design = JSON.parse(readFileSync(join(ref, 'design/doc-triage.app.json'), 'utf8'))
const examples = ['01-good-answers.json', '03-changed-file-is-judged-again.json'].map((name) => ({ name, text: readFileSync(join(ref, 'cases/', name), 'utf8') }))
const scenario = (name: string) => ({ case_version: '0.1', name, files: { 'a.txt': 'x' }, model: [{ when: { system: 'You review documents' }, reply: { json: { judged: [] } } }], steps: [{ run: 'review' }], expect: { files: { 'wrong.txt': 'guess' } } })

describe('proposed scenarios', () => {
  it('asks for scenarios only, numbers them after the existing cases, and never keeps a guessed expectation', async () => {
    const model = scriptedModel(inOrder([JSON.stringify([scenario('An empty folder'), scenario('Declined move!')])]))
    const r = await proposeCases({ design, client: model, examples })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.cases.map((c) => c.name)).toEqual(['04-an-empty-folder.json', '05-declined-move.json'])
    expect(JSON.parse(r.cases[0]!.text).expect).toEqual({})
    expect(model.calls[0]!.system).toContain('Leave "expect" as {}')
    expect(model.calls[0]!.user).toContain('"identity"')
    expect(model.calls[0]!.user).toContain('good answers')
  })

  it('sends the problems back, whether the reply is not a case or the app cannot take it, and gives up with them', async () => {
    const notACase = { name: 'x' }
    const model = scriptedModel(inOrder(['no idea', JSON.stringify([notACase]), JSON.stringify([scenario('Fine')])]))
    const seen: string[][] = []
    const r = await proposeCases({ design, client: model, examples, check: (cs) => (seen.push(cs.map((c) => c.name)), []) })
    expect(r.ok && r.attempts).toBe(3)
    expect(model.calls[1]!.user).toContain('was not JSON')
    expect(model.calls[2]!.user).toContain('case 1:')
    expect(seen[0]).toEqual(['04-fine.json'])

    const stubborn = scriptedModel(() => JSON.stringify([scenario('Same')]))
    const g = await proposeCases({ design, client: stubborn, examples, maxRepairs: 1, check: () => ['steps[0].run: "review" is not an action of the design'] })
    expect(g.ok).toBe(false)
    if (g.ok) return
    expect(g.attempts).toBe(2)
    expect(g.issues[0]).toContain('is not an action')
  })
})

describe('recording what the app did', () => {
  const observed: Observed = { calls: [{}] as never, records: {}, outcomes: [{ 'a.txt': 'written' }, {}], files: { 'a.txt': 'x', 'needs-action/a.txt': 'x' } }

  it('fills the expectation from the run, so the recorded case passes against that run and fails against a different one', () => {
    const recorded = recordExpectations(JSON.stringify(scenario('Any')), observed)
    const c = parseCase(recorded)
    expect(checkCase(c.expect, observed)).toEqual([])
    expect(checkCase(c.expect, { ...observed, outcomes: [{ 'a.txt': 'skipped:declined' }, {}] }).length).toBeGreaterThan(0)
  })

  it('says in plain lines what happened', () => {
    expect(describeObserved(observed)).toEqual(['Step 1: a.txt written.', 'Step 2: nothing to do.', 'Afterwards the folder holds a.txt, needs-action/a.txt.', 'The model was called 1 time.'])
    expect(describeObserved({ calls: [], records: {}, outcomes: [], files: {} })).toEqual(['Afterwards the folder is empty.', 'The model was not called.'])
  })
})
