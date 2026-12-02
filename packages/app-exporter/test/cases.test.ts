// @vitest-environment node
// The behaviour cases of the document app (packages/doc-triage-reference/cases, the test kit's format) run against the export's lowered
// flows and steps. They are the cases the hand-written app and the generated app pass: what the model is asked, the records written,
// what became of each item and the files on disk afterwards must be the same.
import { assertCase, parseCase, runCase } from '@buildaharness/runtime/testkit'
import { describe, expect, it } from 'vitest'
import { exportDesign } from '../src/export.js'
import { planSteps } from '../src/plan.js'
import { validateDesignShape } from '@buildaharness/flow-spec/design'
import { caseFiles, caseText, docTriage, exportDesign } from './designs.js'
import { exportTarget } from './export-target.js'

const design = docTriage()
const result = exportDesign(design, { runtime: 'langgraph' })
const shaped = validateDesignShape(design)
if (!shaped.ok) throw new Error('the document design is not valid')
const { steps } = planSteps(shaped.design)

describe('the cases of the document app, against the export', () => {
  it('has the cases the generator design asks for', () => {
    expect(caseFiles().length).toBeGreaterThanOrEqual(14)
  })

  it.each(caseFiles())('%s', async (file) => {
    const c = parseCase(caseText(file))
    const observed = await runCase(c, (env) => exportTarget(result, steps, env))
    assertCase(c, observed)
    expect(observed.unmatched).toEqual([])
  })
})
