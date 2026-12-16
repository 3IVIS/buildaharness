// `bah compare <before> <after>`: the same cases run against two versions of a project, so a change (a setting, a safety level, a
// part) is seen by what it does to a set of scenarios. The cases are the first project's. The model is scripted, so the run is
// exact: a case that differs differs because the app does, not by chance. (Runs against a real model vary; that needs repeats and
// is not what this does.)
import type { Project } from '@buildaharness/project'
import { runProjectCases, type CaseResult } from './run-cases.js'

export interface CaseComparison {
  name: string
  before: CaseResult
  after: CaseResult
  /** `same`: both pass or both fail alike. `fixed`: failed before, passes now. `broke`: passed before, fails now. */
  change: 'same' | 'fixed' | 'broke'
}

export async function compareProjects(before: Project, after: Project): Promise<CaseComparison[]> {
  const cases = before.cases
  const [a, b] = [await runProjectCases(before, cases), await runProjectCases(after, cases)]
  return cases.map((c, i) => {
    const x = a[i]!
    const y = b[i]!
    return { name: c.name, before: x, after: y, change: x.ok === y.ok ? 'same' : y.ok ? 'fixed' : 'broke' }
  })
}

export function formatComparison(rows: readonly CaseComparison[]): string {
  const lines = rows.map((r) => `${r.change === 'same' ? '  ' : r.change === 'broke' ? '- ' : '+ '}${r.before.ok ? 'pass' : 'FAIL'} -> ${r.after.ok ? 'pass' : 'FAIL'}  ${r.name}${r.change === 'broke' ? `\n      ${r.after.problems[0] ?? ''}` : ''}`)
  const broke = rows.filter((r) => r.change === 'broke').length
  const fixed = rows.filter((r) => r.change === 'fixed').length
  lines.push('', `${rows.length} cases: ${broke} newly failing, ${fixed} newly passing, ${rows.length - broke - fixed} unchanged.`)
  return lines.join('\n')
}
