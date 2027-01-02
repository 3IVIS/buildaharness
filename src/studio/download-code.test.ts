import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { codeZip } from './download-code'

const ROOT = join(__dirname, '../../packages/doc-triage-reference')
const design = JSON.parse(readFileSync(join(ROOT, 'design/doc-triage.app.json'), 'utf8'))
const cases = readdirSync(join(ROOT, 'cases')).filter((f) => f.endsWith('.json')).map((name) => ({ name, text: readFileSync(join(ROOT, 'cases', name), 'utf8') }))

describe('the code download', () => {
  it('holds the project with its cases under one folder', async () => {
    const zip = await codeZip(design, cases)
    if (!zip.ok) throw new Error(zip.message)
    const files = unzipSync(zip.bytes)
    expect(zip.fileName).toBe('doc-triage-code.zip')
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['doc-triage/package.json', 'doc-triage/README.md', 'doc-triage/src/cli.ts', 'doc-triage/test/cases.test.ts']))
    expect(Object.keys(files).filter((f) => f.startsWith('doc-triage/cases/'))).toHaveLength(cases.length)
    expect(JSON.parse(strFromU8(files['doc-triage/package.json']!)).name).toBe('doc-triage')
  })

  it('works for a design that names cases when none are at hand, and leaves the design alone', async () => {
    const zip = await codeZip(design, [])
    expect(zip.ok).toBe(true)
    expect(design.cases).toBe('cases/')
  })

  it('says why when the design cannot be generated', async () => {
    const zip = await codeZip({ ...design, app_steps: { x: {} } }, cases)
    expect(zip.ok).toBe(false)
  })
})
