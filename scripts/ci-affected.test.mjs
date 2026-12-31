// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ALL, JOBS, affectedJobs, lockfilePackages, readDependents } from './ci-affected.mjs'

const root = resolve(__dirname, '..')
const dependents = readDependents(root)
const run = (files, lockfile = []) => affectedJobs(files, { dependents, lockfile })
const ALWAYS = ['changes', 'frontend', 'frontend-tests', 'docs-stats']

describe('ci-affected', () => {
  it('covers every job of ci.yml, and each of those is gated on the answer', () => {
    const ci = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8').split('\njobs:\n')[1]
    const blocks = ci.split(/^  (?=[a-z][\w-]*:$)/m).filter((b) => /^[a-z][\w-]*:\n/.test(b))
    const names = blocks.map((b) => b.slice(0, b.indexOf(':')))
    expect(names.filter((n) => !ALWAYS.includes(n)).sort()).toEqual(Object.keys(JOBS).sort())
    for (const b of blocks) {
      const name = b.slice(0, b.indexOf(':'))
      if (ALWAYS.includes(name)) continue
      expect(b).toContain(`if: contains(fromJSON(needs.changes.outputs.jobs), '${name}')`)
    }
  })
  it('names only packages that exist', () => {
    const known = [...Object.keys(dependents), 'adapter', 'mastra', 'studio']
    expect(Object.values(JOBS).flat().filter((n) => !known.includes(n))).toEqual([])
  })
  it('runs everything for a path it does not know', () => {
    for (const f of ['spec/define.ts', 'package.json', '.github/workflows/ci.yml', 'scripts/x.mjs', 'templates/a', 'packages/gone/x.ts']) expect(run([f])).toEqual(ALL)
  })
  it('runs a package and everything that depends on it', () => {
    const jobs = run(['packages/runtime/src/x.ts'])
    for (const j of ['runtime-package', 'chat-ui-package', 'aielia-package', 'react-package', 'adapter']) expect(jobs).toContain(j)
    expect(run(['packages/react/src/x.ts'])).toEqual(['react-package'])
  })
  it('runs no Python suite for a desktop version bump, and nothing extra for docs', () => {
    expect(run(['packages/desktop/package.json', 'package-lock.json'], ['desktop'])).toEqual(['aielia-package', 'chat-ui-package'])
    expect(run(['README.md', 'docs/a.md', 'packages/runtime/README.md'])).toEqual([])
  })
  it('runs the Python suites for an adapter change, and not the package jobs', () => {
    const jobs = run(['adapter/main.py'])
    expect(jobs).toContain('exports')
    expect(jobs.filter((j) => j.endsWith('-package'))).toEqual([])
  })
  it('reads a lockfile change, and gives up on one outside the workspaces', () => {
    const base = { lockfileVersion: 3, packages: { 'packages/desktop': { version: '1' }, 'node_modules/a': { version: '1' } } }
    expect(lockfilePackages(base, { ...base, packages: { ...base.packages, 'packages/desktop': { version: '2' } } })).toEqual(['desktop'])
    expect(lockfilePackages(base, { ...base, packages: { ...base.packages, 'node_modules/a': { version: '2' } } })).toBeUndefined()
    expect(affectedJobs(['package-lock.json'], { dependents, lockfile: undefined })).toEqual(ALL)
  })
})
