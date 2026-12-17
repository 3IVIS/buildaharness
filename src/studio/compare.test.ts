import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { packProject, projectFromDesign } from '@buildaharness/project'
import { compareResults, readKept, summarise } from './compare'

const ref = join(__dirname, '../../packages/doc-triage-reference')
const design = JSON.parse(readFileSync(join(ref, 'design/doc-triage.app.json'), 'utf8'))
const caseText = readFileSync(join(ref, 'cases/01-good-answers.json'), 'utf8')
const bytesOf = (cases: { name: string; text: string }[]): Uint8Array => {
  const packed = packProject(projectFromDesign(design, { cases }))
  if (!packed.ok) throw new Error(JSON.stringify(packed.issues))
  return packed.bytes
}

describe('comparing two projects', () => {
  it('reads a kept project into its design and cases, and says why one does not read', () => {
    const r = readKept(bytesOf([{ name: 'a.json', text: caseText }]))
    expect(r.ok && r.kept.cases.map((c) => c.name)).toEqual(['a.json'])
    expect(readKept(new Uint8Array([1, 2, 3])).ok).toBe(false)
  })

  it('marks each case as unchanged, newly failing or newly passing, and sums them up', () => {
    const ok = (name: string) => ({ name, ok: true, problems: [] })
    const bad = (name: string) => ({ name, ok: false, problems: ['wrong'] })
    const rows = compareResults([ok('a'), ok('b'), bad('c'), bad('d')], [ok('a'), bad('b'), ok('c'), bad('d')])
    expect(rows.map((r) => r.change)).toEqual(['same', 'broke', 'fixed', 'same'])
    expect(summarise(rows)).toBe('4 cases: 1 newly failing, 1 newly passing, 2 unchanged.')
    expect(summarise(compareResults([ok('a')], [ok('a')]))).toContain('No case changed')
  })
})
