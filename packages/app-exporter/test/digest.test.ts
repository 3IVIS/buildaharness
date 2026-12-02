// @vitest-environment node
// The meeting-digest design (packages/app-generator/test/fixtures/meeting-digest): nested lists and length limits in the answer entry, and a
// report file written by parts.report_file. Its cases run against the lowered flows and the steps of the export, in this process; the
// frameworks themselves run them in adapter/tests/test_export_app_design_digest.py.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertCase, parseCase, runCase } from '@buildaharness/runtime/testkit'
import { validateDesignShape } from '@buildaharness/flow-spec/design'
import { describe, expect, it } from 'vitest'
import { planSteps } from '../src/plan.js'
import { exportDesign } from './designs.js'
import { exportTarget } from './export-target.js'

const fixture = join(dirname(fileURLToPath(import.meta.url)), '../../app-generator/test/fixtures/meeting-digest')
const files = readdirSync(join(fixture, 'cases')).filter((f) => f.endsWith('.json')).sort()
const design = JSON.parse(readFileSync(join(fixture, 'meeting-digest.app.json'), 'utf8'))

describe('the meeting-digest design', () => {
  const result = exportDesign(design, { runtime: 'langgraph' })
  const shaped = validateDesignShape(design)
  if (!shaped.ok) throw new Error('the design is not valid')
  const { steps } = planSteps(shaped.design)

  it('exports its three actions as three flows, the report as a step of the shared parts', () => {
    expect(result.flows.map((f) => f.name)).toEqual(['extract', 'list', 'digest'])
    expect(steps.reports).toEqual({
      'digest.report': {
        judgement: 'action_items',
        folder: { env: 'MEETDIGEST_FOLDER', setting: 'notesFolder' },
        file: { env: 'MEETDIGEST_DIGEST_FILE', setting: 'digestFile', default: 'digest.md' },
        title: 'Action items',
        groupBy: 'owner',
        itemsField: 'items',
      },
    })
  })

  it.each(files)('%s', async (file) => {
    const c = parseCase(readFileSync(join(fixture, 'cases', file), 'utf8'))
    const outcomes = (s: Record<string, any>) => ({
      written: s.written,
      alreadyDone: s.alreadyDone,
      skipped: s.leftOut.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason })),
      unanswered: s.unanswered,
      failed: s.failed,
      notAsked: s.notAsked,
    })
    const observed = await runCase(c, (env) => exportTarget(result, steps, env, { judging: 'extract', outcomes }))
    assertCase(c, observed)
    expect(observed.unmatched).toEqual([])
  })
})
