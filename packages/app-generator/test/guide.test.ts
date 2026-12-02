// @vitest-environment node
// The guide (docs/app-from-parts/README.md) is what a newcomer builds from. Its first design and case are generated here, so the
// guide cannot drift from what the generator accepts, and the generated cases run against the generated app's own tests elsewhere.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { generateProject } from '../src/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const guide = readFileSync(join(here, '../../../docs/app-from-parts/README.md'), 'utf8')

/** The first fenced json block after `marker` that starts with `start`. */
function jsonAfter(marker: string, start: string): unknown {
  const from = marker === '' ? 0 : guide.indexOf(marker)
  expect(from, `guide has "${marker}"`).toBeGreaterThanOrEqual(0)
  const open = guide.indexOf('```json\n' + start, from)
  expect(open, `a json block starting ${start}`).toBeGreaterThanOrEqual(0)
  const body = guide.slice(open + '```json\n'.length, guide.indexOf('\n```', open))
  return JSON.parse(body)
}

describe('the guide', () => {
  it('first design and its case are generated without a refusal', () => {
    const design = jsonAfter('## 3. A first design', '{\n  "design_version"')
    const kase = jsonAfter('cases/01-keeps-and-drops.json', '{ "case_version"')
    const files = generateProject(design, { cases: [{ name: '01-keeps-and-drops.json', text: JSON.stringify(kase) }] })
    expect(files.map((f) => f.path)).toContain('src/actions/check.ts')
  })

  it('names every command it shows', () => {
    for (const word of ['buildaharness-generate', '--check', '--out', 'overrides', 'cases/']) expect(guide).toContain(word)
  })
})
