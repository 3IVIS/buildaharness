// @vitest-environment node
// A design whose settings are all of one type must still typecheck: the generated `config set` once failed on it.
import { mkdtemp, rm } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { generateProject, writeProject } from '../src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc } from './support.js'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })
const problem = libraryProblem()
const FIXTURE = join(REPO, 'packages/app-generator/test/fixtures/switches/switch-demo.app.json')

const ONLY: Record<string, Record<string, unknown>> = {
  string: { label: { type: 'string', default: 'demo' }, other: { type: 'string' } },
  boolean: { shout: { type: 'boolean' }, quiet: { type: 'boolean' } },
  number: { limit: { type: 'positive', integer: true, default: 3 }, depth: { type: 'positive', integer: true, default: 2 } },
  enum: { mode: { type: 'enum', choices: ['a', 'b'], default: 'a' }, kind: { type: 'enum', choices: ['x', 'y'], default: 'x' } },
  list: { tags: { type: 'list', default: ['a'] }, names: { type: 'list' } },
  none: {},
  single: { label: { type: 'string', default: 'demo' } },
}

describe.skipIf(problem)('a design whose settings are all of one type', () => {
  for (const [kind, settings] of Object.entries(ONLY)) {
    it(`typechecks with only ${kind} settings`, async () => {
      const design = JSON.parse(await readFile(FIXTURE, 'utf8'))
      design.settings = settings
      const files = generateProject(design)
      const dir = join(await mkdtemp(join(tmpdir(), 'bah-onetype-')), 'project')
      try {
        await writeProject(files, dir)
        await linkWorkspaceLibraries(dir)
        const ran = await tsc(dir, ['--noEmit'])
        // Only the project's own files: errors inside the linked libraries are not this test's concern.
        const own = ran.out.split('\n').filter((l) => /^(src|test)\//.test(l))
        expect(own, kind).toEqual([])
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })
  }
})
