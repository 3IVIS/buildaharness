// Comparing two kept projects by what a change does to a set of scenarios: the first project's cases run against both, with a
// scripted model, so a case that differs differs because the app does. (Same idea as `bah compare`; real-model runs vary and are
// not what this does.)
import { readProject, unpackProject } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'
import type { CaseResult } from '../app-screen/run-controller'

export interface KeptDesign {
  name: string
  design: unknown
  cases: { name: string; text: string }[]
}

export type ReadKept = { ok: true; kept: KeptDesign } | { ok: false; message: string }

export function readKept(bytes: Uint8Array): ReadKept {
  const unpacked = unpackProject(bytes)
  if (!unpacked.ok) return { ok: false, message: `This is not a project file: ${unpacked.issues.map((i) => i.message).join('; ')}` }
  const read = readProject(unpacked.files, { catalogue: partsFile as never })
  if (!read.ok) return { ok: false, message: `This project does not read: ${read.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}` }
  return { ok: true, kept: { name: read.project.manifest.name, design: read.project.design, cases: read.project.cases } }
}

export interface CaseChange {
  name: string
  before: CaseResult
  after: CaseResult
  /** `same`: both pass or both fail alike. `fixed`: failed before, passes now. `broke`: passed before, fails now. */
  change: 'same' | 'fixed' | 'broke'
}

export function compareResults(before: readonly CaseResult[], after: readonly CaseResult[]): CaseChange[] {
  return before.map((x, i) => {
    const y = after[i] ?? { name: x.name, ok: false, problems: ['no result'] }
    return { name: x.name, before: x, after: y, change: x.ok === y.ok ? 'same' : y.ok ? 'fixed' : 'broke' }
  })
}

export function summarise(rows: readonly CaseChange[]): string {
  const broke = rows.filter((r) => r.change === 'broke').length
  const fixed = rows.filter((r) => r.change === 'fixed').length
  const same = rows.length - broke - fixed
  if (broke === 0 && fixed === 0) return `No case changed: all ${rows.length} give the same result with both designs.`
  return `${rows.length} cases: ${broke} newly failing, ${fixed} newly passing, ${same} unchanged.`
}
