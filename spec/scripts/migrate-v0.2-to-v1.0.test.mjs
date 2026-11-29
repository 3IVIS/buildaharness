// @vitest-environment node
// The v0.2.0 → v1.0.0 migration: version bumped, harness_meta added disabled, nothing else touched.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, 'migrate-v0.2-to-v1.0.mjs')
const FLOWS = join(HERE, '..', '..', 'flows')
const work = mkdtempSync(join(tmpdir(), 'migrate-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const flows = readdirSync(FLOWS).filter((f) => f.endsWith('.json'))

describe('migrate-v0.2-to-v1.0', () => {
  it('has reference flows to run on', () => {
    expect(flows.length).toBeGreaterThan(0)
  })

  it.each(flows)('migrates a v0.2.0 copy of %s without losing a field', (name) => {
    const original = JSON.parse(readFileSync(join(FLOWS, name), 'utf8'))
    original.spec_version = '0.2.0'
    delete original.harness_meta
    const input = join(work, `in-${name}`)
    const output = join(work, `out-${name}`)
    writeFileSync(input, JSON.stringify(original))

    execFileSync(process.execPath, [SCRIPT, input, output], { stdio: 'pipe' })

    const migrated = JSON.parse(readFileSync(output, 'utf8'))
    expect(migrated).toEqual({ ...original, spec_version: '1.0.0', harness_meta: { harness_version: '0.0.0', enabled: false } })
  })
})
