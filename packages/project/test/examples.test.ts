// @vitest-environment node
// Every example design of the app generator, wrapped into a project, packed, unpacked, read, generated, built and tested: the project
// is the same application as the bare design file.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openProjectFolder, readProjectFolder, writeProjectFolder } from '../node/index.js'
import { packProject, planSafetyLevel, projectFromDesign, readProject, unpackProject, SAFETY_LEVEL_IDS } from '../src/index.js'
import { REPO, catalogue, examples, text } from './support.js'

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 })

// The generator is a development dependency and is used built, as a user gets it. Where it is not built (a job that does not build it) the
// whole file is skipped, and the job that builds it runs these. The specifier is a variable so that a bundler does not resolve it early.
const GENERATOR = '@buildaharness/app-generator'
const generator = existsSync(join(REPO, 'packages/app-generator/dist/index.js')) ? ((await import(/* @vite-ignore */ GENERATOR)) as typeof import('@buildaharness/app-generator')) : undefined
const generateProject: typeof import('@buildaharness/app-generator').generateProject = (...args) => generator!.generateProject(...args)
const writeProject: typeof import('@buildaharness/app-generator').writeProject = (...args) => generator!.writeProject(...args)

/** Where the example's hand-written module goes in the generated app. */
const FILLED_INTO: Record<string, string> = { 'rating.filled.txt': 'src/app/rating.ts', 'chat-hooks.filled.txt': 'src/chat-hooks.ts' }

/** The design file as the project holds it: what a runtime hands to the generator. */
const rawDesign = (p: { files: Record<string, string | Uint8Array>; designPath: string }) => JSON.parse(text(p.files[p.designPath]))

const libraryProblem = (): string | undefined => {
  for (const file of ['packages/runtime/dist/index.js', 'packages/runtime/dist/testkit.js', 'packages/app-node/dist/index.js', 'spec/dist/esm/design.js']) {
    if (!existsSync(join(REPO, file))) return `${file} is not built`
  }
  return undefined
}

async function link(projectDir: string): Promise<void> {
  const modules = join(projectDir, 'node_modules')
  await mkdir(join(modules, '@buildaharness'), { recursive: true })
  await mkdir(join(modules, '@types'), { recursive: true })
  await symlink(join(REPO, 'packages/runtime'), join(modules, '@buildaharness/runtime'))
  await symlink(join(REPO, 'packages/app-node'), join(modules, '@buildaharness/app-node'))
  for (const name of ['zod', 'typescript', 'vitest']) await symlink(join(REPO, 'node_modules', name), join(modules, name))
  await symlink(join(REPO, 'node_modules/@types/node'), join(modules, '@types/node'))
}

const run = (cwd: string, script: string, args: string[]): Promise<{ code: number; out: string }> =>
  new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...process.env, NO_COLOR: '1', CI: '1' } })
    let out = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', fail)
    child.on('close', (code) => done({ code: code ?? 1, out }))
  })

describe.skipIf(!generator)('the example designs as projects', () => {
  for (const example of examples()) {
    describe(example.name, () => {
      const assets = Object.fromEntries(Object.entries(example.filled).map(([name, body]) => [`assets/${name}`, body]))
      const wrapped = () => projectFromDesign(example.design, { cases: example.cases, extra: assets })

      it('wraps, reads against the part descriptions, and survives a folder and a .bah round trip', async () => {
        const files = wrapped()
        const read = readProject(files, { catalogue })
        expect(read.ok, JSON.stringify(!read.ok && read.issues)).toBe(true)
        if (!read.ok) return
        expect(read.warnings).toEqual([])
        expect(read.project.cases.map((c) => c.name)).toEqual(example.cases.map((c) => c.name))
        const packed = packProject(files, { catalogue })
        expect(packed.ok).toBe(true)
        if (!packed.ok) return
        const unpacked = unpackProject(packed.bytes)
        expect(unpacked.ok).toBe(true)
        if (!unpacked.ok) return
        const again = readProject(unpacked.files, { catalogue })
        expect(again.ok).toBe(true)
        if (!again.ok) return
        expect(again.project.design).toEqual(read.project.design)
        expect(again.project.cases).toEqual(read.project.cases)
        const dir = await mkdtemp(join(tmpdir(), 'bah-project-folder-'))
        try {
          expect((await writeProjectFolder(dir, unpacked.files)).ok).toBe(true)
          const opened = await openProjectFolder(dir)
          expect(opened.ok).toBe(true)
          const folder = await readProjectFolder(dir)
          expect(folder.ok && Object.keys(folder.files).sort()).toEqual(Object.keys(unpacked.files).sort())
          if (folder.ok) for (const [p, f] of Object.entries(unpacked.files)) expect(text(folder.files[p]), p).toBe(text(f))
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      it('every safety level gives a project that reads and generates', () => {
        for (const level of SAFETY_LEVEL_IDS) {
          const files = projectFromDesign(example.design, { cases: example.cases, extra: assets, safetyLevel: level })
          const read = readProject(files, { catalogue })
          expect(read.ok, `${level}: ${JSON.stringify(!read.ok && read.issues)}`).toBe(true)
          if (read.ok) expect(() => generateProject(rawDesign(read.project), { cases: read.project.cases })).not.toThrow()
        }
      })

      it('generates the same application as the bare design file', () => {
        const read = readProject(wrapped(), { catalogue })
        expect(read.ok).toBe(true)
        if (!read.ok) return
        const fromProject = generateProject(rawDesign(read.project), { cases: read.project.cases })
        const bare = generateProject(planSafetyLevel(example.design, 'ask_big').design, { cases: example.cases })
        expect(fromProject.map((f) => [f.path, f.content])).toEqual(bare.map((f) => [f.path, f.content]))
      })

      it.skipIf(libraryProblem())('the generated app typechecks and passes its own tests', async () => {
        const read = readProject(wrapped(), { catalogue })
        expect(read.ok).toBe(true)
        if (!read.ok) return
        const files = generateProject(rawDesign(read.project), { cases: read.project.cases })
        const dir = join(await mkdtemp(join(tmpdir(), `bah-project-${example.name}-`)), 'app')
        try {
          await writeProject(files, dir)
          await link(dir)
          for (const f of files.filter((x) => x.yours)) {
            const asset = Object.entries(FILLED_INTO).find(([, target]) => target === f.path)?.[0]
            expect(asset, `${example.name}: nothing in the project fills ${f.path}`).toBeTruthy()
            await writeFile(join(dir, f.path), text(read.project.files[`assets/${asset}`]))
          }
          const tsc = await run(dir, join(dir, 'node_modules/typescript/bin/tsc'), ['--noEmit'])
          expect(tsc, tsc.out).toMatchObject({ code: 0 })
          const tests = await run(dir, join(dir, 'node_modules/vitest/vitest.mjs'), ['run', '--reporter=default'])
          expect(tests.code, tests.out).toBe(0)
          expect(tests.out).toContain('cases.test.ts')
        } finally {
          await rm(dirname(dir), { recursive: true, force: true })
        }
      })
    })
  }
})
