// @vitest-environment node
// The generator's second example (packages/app-generator/examples/notes): other names, another judgement, an excluded folder, no decision.
// Its model temperature is 0.2, which the export carries to the model call.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertCase, parseCase, runCase } from '@buildaharness/runtime/testkit'
import { validateDesignShape } from '@buildaharness/flow-spec/design'
import { describe, expect, it } from 'vitest'
import { planSteps } from '../src/plan.js'
import { exportDesign, notes } from './designs.js'
import { exportTarget } from './export-target.js'

const cases = join(dirname(fileURLToPath(import.meta.url)), '../../app-generator/examples/notes/cases')
const files = readdirSync(cases).filter((f) => f.endsWith('.json')).sort()

describe('the notes design', () => {
  const design = notes()
  const result = exportDesign(design, { runtime: 'langgraph' })
  const shaped = validateDesignShape(design)
  if (!shaped.ok) throw new Error('the notes design is not valid')
  const { steps } = planSteps(shaped.design)

  it('exports its two actions, with no plan and apply flows', () => {
    expect(result.flows.map((f) => f.name)).toEqual(['check', 'notes'])
  })

  it.each(files)('%s', async (file) => {
    const c = parseCase(readFileSync(join(cases, file), 'utf8'))
    const outcomes = (s: Record<string, any>) => ({
      written: s.kept,
      alreadyDone: s.unchanged,
      skipped: s.leftOut.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason })),
      unanswered: s.unanswered,
      failed: s.failed,
      notAsked: s.notAsked,
    })
    const observed = await runCase(c, (env) => exportTarget(result, steps, env, { judging: 'check', outcomes }))
    assertCase(c, observed)
    expect(observed.unmatched).toEqual([])
  })
})
