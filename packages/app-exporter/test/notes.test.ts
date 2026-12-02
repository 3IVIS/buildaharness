// @vitest-environment node
// The generator's second example (packages/app-generator/examples/notes): other names, another judgement, an excluded folder, no decision.
// Its model temperature is 0.2, which an export cannot carry (the compilers ask at 0), so the design as it stands is refused; with the
// temperature at 0 the same cases pass against the export.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertCase, parseCase, runCase } from '@buildaharness/runtime/testkit'
import { validateDesignShape } from '@buildaharness/flow-spec/design'
import { describe, expect, it } from 'vitest'
import { ExportError } from '../src/errors.js'
import { exportDesign } from '../src/export.js'
import { planSteps } from '../src/plan.js'
import { exportDesign, notes } from './designs.js'
import { exportTarget } from './export-target.js'

const cases = join(dirname(fileURLToPath(import.meta.url)), '../../app-generator/examples/notes/cases')
const files = readdirSync(cases).filter((f) => f.endsWith('.json')).sort()

const atZero = (): any => {
  const d = notes()
  d.judgements.keep_or_drop.temperature = 0
  return d
}

describe('the notes design', () => {
  it('is refused as it stands: the export asks at temperature 0', () => {
    expect(() => exportDesign(notes(), { runtime: 'langgraph' })).toThrow(ExportError)
    try {
      exportDesign(notes(), { runtime: 'langgraph' })
    } catch (e) {
      expect((e as ExportError).issues).toEqual([{ path: 'judgements.keep_or_drop.temperature', message: expect.stringContaining('temperature 0') }])
    }
  })

  const design = atZero()
  const result = exportDesign(design, { runtime: 'langgraph' })
  const shaped = validateDesignShape(design)
  if (!shaped.ok) throw new Error('the notes design is not valid')
  const { steps } = planSteps(shaped.design)

  it('exports its two actions, with no plan and apply flows', () => {
    expect(result.flows.map((f) => f.name)).toEqual(['check', 'notes'])
  })

  it.each(files)('%s', async (file) => {
    const c = parseCase(readFileSync(join(cases, file), 'utf8'))
    // the cases ask for the app's own temperature; the export's is 0
    for (const call of c.expect.calls ?? []) delete call.temperature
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
