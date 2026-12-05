// @vitest-environment node
// The proof of fidelity. The document app is generated from the design its hand-written reference app was written from, into a
// temporary folder, and must then install against the workspace libraries, typecheck, build, pass the same cases and show the same
// behaviour as the reference app.
import { readFileSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createMemorySettingsStore, type AppEvent, type Decision } from '@buildaharness/runtime'
import { assertCase, outcomesOf, parseCase, runCase, type CaseEnv, type CaseTarget } from '@buildaharness/runtime/testkit'
import { vi, afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp as createReferenceApp } from '../../doc-triage-reference/src/app.js'
import { loadBuilt, DATA, type CreateApp } from './behaviour-support.js'
import { NOTES_DESIGN, REFERENCE, REFERENCE_DESIGN, generateAndLink, libraryProblem, node, tsc, vitest } from './support.js'

// builds and typechecks whole generated projects: the root run's default of 5 s is too short
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const problem = libraryProblem()
const caseDir = join(REFERENCE, 'cases')
const caseFiles = readdirSync(caseDir).filter((f) => f.endsWith('.json')).sort()

/** The app as a case drives it (the same driver for any app with this interface). */
function target(createApp: CreateApp) {
  return (env: CaseEnv): CaseTarget => {
    const app = createApp({ folder: env.root, backend: 'anthropic', capUsd: 1 }, { fs: env.fs as never, dataDir: DATA, settings: createMemorySettingsStore(), client: env.model })
    let pending: Decision | undefined
    const finish = (job: ReturnType<typeof app.session.start>) => {
      job.subscribe((e: AppEvent) => {
        if (e.kind === 'decision') pending = e.request
      })
      return job.done
    }
    return {
      async run(action, input) {
        const outcome = await finish(app.session.start(action, input))
        if (outcome.status !== 'done') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)
        if (action !== 'review') return {}
        const r = outcome.result as any
        return outcomesOf({
          written: r.written.map((v: { documentId: string }) => ({ id: v.documentId, record: v })),
          alreadyDone: r.alreadyDone,
          skipped: [...r.notJudged, ...r.skippedPaths.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason }))],
          unanswered: r.unanswered,
          failed: r.failed,
          notAsked: r.notAsked,
        })
      },
      async decide(choice) {
        const d = pending!
        pending = undefined
        const outcome = await finish(app.session.resolve(d.id, { choice: choice as 'approve' | 'decline', fingerprint: d.fingerprint }))
        if (outcome.status === 'failed') return { move: outcome.retryable ? 'refused:changed' : 'refused' }
        if (outcome.status !== 'done') return { move: 'stopped' }
        const r = outcome.result as any
        if (r.declined) return { move: 'declined' }
        return {
          ...Object.fromEntries((r.moved ?? []).map((id: string) => [id, 'moved'])),
          ...Object.fromEntries((r.restored ?? []).map((id: string) => [id, 'restored'])),
          ...Object.fromEntries([...(r.failed ?? []), ...(r.conflicts ?? [])].map((f: { id: string; reason: string }) => [f.id, f.reason])),
        }
      },
      async records() {
        const out: Record<string, unknown> = {}
        for (const name of await env.fs.readDir(`${DATA}/data`)) {
          const entry = JSON.parse((await env.fs.readTextFile(`${DATA}/data/${name}`)) ?? 'null') as { key?: string; value?: { record?: unknown } } | null
          if (entry?.key?.startsWith('judged:')) out[entry.key.slice('judged:'.length)] = entry.value?.record
        }
        return out
      },
    }
  }
}

describe.skipIf(problem)(`the generated document app${problem ? ` (skipped: ${problem})` : ''}`, () => {
  let dir: string
  beforeAll(async () => {
    dir = await generateAndLink(REFERENCE_DESIGN, 'bah-fidelity-')
  }, 60_000)
  afterAll(async () => {
    if (dir) await rm(dirname(dir), { recursive: true, force: true })
  })

  it('typechecks', async () => {
    const ran = await tsc(dir, ['--noEmit'])
    expect(ran.out).toBe('')
    expect(ran.code).toBe(0)
  })

  it('builds, and the built command line runs', async () => {
    const built = await tsc(dir, ['-p', 'tsconfig.build.json'])
    expect(built.out).toBe('')
    expect(built.code).toBe(0)
    expect(await node(dir, join(dir, 'dist/main.js'), ['--version'])).toEqual({ code: 0, out: '0.1.0\n' })
    const help = await node(dir, join(dir, 'dist/main.js'), ['--help'])
    for (const command of ['review', 'list', 'move', 'undo', 'config']) expect(help.out).toContain(command)
  })

  it('passes its own tests, which include every case of the design', async () => {
    const ran = await vitest(dir)
    expect(ran.code, ran.out).toBe(0)
    expect(ran.out).toMatch(/test\/cases\.test\.ts\s+\(14 tests\)/)
  })

  it('holds the very cases of the design, byte for byte', () => {
    expect(readdirSync(join(dir, 'cases')).sort()).toEqual(caseFiles)
    for (const f of caseFiles) expect(readFileSync(join(dir, 'cases', f), 'utf8'), f).toBe(readFileSync(join(caseDir, f), 'utf8'))
  })

  it('observes exactly what the reference app observes on each case, with the shared case runner', async () => {
    const generated = await loadBuilt(dir)
    for (const f of caseFiles) {
      const c = parseCase(readFileSync(join(caseDir, f), 'utf8'))
      const reference = await runCase(c, target(createReferenceApp as unknown as CreateApp))
      const made = await runCase(c, target(generated))
      assertCase(c, reference)
      assertCase(c, made)
      expect(made, f).toEqual(reference)
      expect(made.unmatched, f).toEqual([])
    }
  })
})

describe.skipIf(problem)('a second, different design', () => {
  let dir: string
  beforeAll(async () => {
    dir = await generateAndLink(NOTES_DESIGN, 'bah-notes-')
  }, 60_000)
  afterAll(async () => {
    if (dir) await rm(dirname(dir), { recursive: true, force: true })
  })

  it('typechecks, builds and passes its own cases', async () => {
    expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
    const ran = await vitest(dir)
    expect(ran.code, ran.out).toBe(0)
    expect(ran.out).toMatch(/test\/cases\.test\.ts\s+\(7 tests\)/)
    expect(await node(dir, join(dir, 'dist/main.js'), ['--version'])).toEqual({ code: 0, out: '0.1.0\n' })
  })

  it('is not the document app: its own name, settings, commands and no move', async () => {
    const help = await node(dir, join(dir, 'dist/main.js'), ['--help'])
    expect(help.out).toContain('note-check')
    for (const command of ['check', 'notes', 'config']) expect(help.out).toContain(command)
    for (const gone of ['move', 'undo', 'review']) expect(help.out).not.toMatch(new RegExp(`^\\s+${gone}\\s`, 'm'))
    expect(readdirSync(join(dir, 'src')).sort()).not.toContain('decisions')
  })
})
