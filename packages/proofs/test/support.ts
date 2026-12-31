// Shared by the tests that generate a real project: where the repository is, how to "install" a generated project against the
// workspace libraries without a network, and how to run its own tools.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateFromFile, writeProject } from '../../app-generator/src/index.js'

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const REFERENCE = join(REPO, 'packages/doc-triage-reference')
export const REFERENCE_DESIGN = join(REFERENCE, 'design/doc-triage.app.json')
export const NOTES_DESIGN = join(REPO, 'packages/app-generator/examples/notes/design/note-check.app.json')

/** The libraries a generated project needs, built; false (with the missing file) when a build is stale or absent. */
export function libraryProblem(): string | undefined {
  for (const file of ['packages/runtime/dist/index.js', 'packages/runtime/dist/testkit.js', 'packages/app-node/dist/index.js', 'spec/dist/esm/design.js']) {
    if (!existsSync(join(REPO, file))) return `${file} is not built: run the builds of spec, runtime and app-node first`
  }
  return undefined
}

/**
 * What `npm install` would give a generated project inside this workspace: its dependencies, linked. The two libraries are the
 * workspace packages themselves (built), the rest come from the repository's own install.
 */
export async function linkWorkspaceLibraries(projectDir: string): Promise<void> {
  const modules = join(projectDir, 'node_modules')
  await mkdir(join(modules, '@buildaharness'), { recursive: true })
  await mkdir(join(modules, '@types'), { recursive: true })
  await symlink(join(REPO, 'packages/runtime'), join(modules, '@buildaharness/runtime'))
  await symlink(join(REPO, 'packages/app-node'), join(modules, '@buildaharness/app-node'))
  for (const name of ['zod', 'typescript', 'vitest']) await symlink(join(REPO, 'node_modules', name), join(modules, name))
  await symlink(join(REPO, 'node_modules/@types/node'), join(modules, '@types/node'))
}

/** Generates `designPath` into a new temporary folder and links the libraries. */
export async function generateAndLink(designPath: string, prefix = 'bah-generated-'): Promise<string> {
  const dir = join(await mkdtemp(join(tmpdir(), prefix)), 'project')
  const { files } = await generateFromFile(designPath)
  await writeProject(files, dir)
  await linkWorkspaceLibraries(dir)
  return dir
}

export interface Ran {
  code: number
  out: string
}

/** Runs `node <script> ...args` in `cwd`, collecting both outputs. */
export function node(cwd: string, script: string, args: string[] = [], env: Record<string, string> = {}): Promise<Ran> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...process.env, NO_COLOR: '1', CI: '1', ...env } })
    let out = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', fail)
    child.on('close', (code) => done({ code: code ?? 1, out }))
  })
}

export const tsc = (cwd: string, args: string[]): Promise<Ran> => node(cwd, join(cwd, 'node_modules/typescript/bin/tsc'), args)
export const vitest = (cwd: string): Promise<Ran> => node(cwd, join(cwd, 'node_modules/vitest/vitest.mjs'), ['run', '--reporter=default'])
