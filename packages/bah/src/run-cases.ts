// `bah test`: the project's cases, run with the same code a page runs. The generated project is written to a temporary folder,
// src/browser-cases.ts is bundled with esbuild (the libraries come from this install), and the cases run against a scripted
// model: no install of the generated project, no network, no key.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { generateProject } from '@buildaharness/app-generator'
import type { Project } from '@buildaharness/project'

export interface CaseResult {
  name: string
  ok: boolean
  problems: string[]
}

/** Every node_modules folder above this install, so the generated code finds @buildaharness/runtime, zod and the rest as this install does. */
function librariesFrom(): string[] {
  const found: string[] = []
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules')
    if (existsSync(candidate)) found.push(candidate)
    if (dirname(dir) === dir) return found
  }
}

export async function runProjectCases(project: Project): Promise<CaseResult[]> {
  if (project.cases.length === 0) return []
  const files = generateProject(project.design, { cases: project.cases, target: 'browser' })
  if (!files.some((f) => f.path === 'src/browser-cases.ts')) throw new Error('This project has no cases that can run here (a chat app\'s cases are not run by bah yet).')
  const dir = await mkdtemp(join(tmpdir(), 'bah-test-'))
  try {
    for (const f of files) {
      const to = join(dir, f.path)
      await mkdir(dirname(to), { recursive: true })
      await writeFile(to, f.content)
    }
    const out = join(dir, 'bundle.mjs')
    await build({ entryPoints: [join(dir, 'src/browser-cases.ts')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: 'node20', nodePaths: librariesFrom(), logLevel: 'silent', banner: { js: "import { createRequire as __bahRequire } from 'node:module'; const require = __bahRequire(import.meta.url);" } })
    const { runCases } = (await import(pathToFileURL(out).href)) as { runCases(files: { name: string; text: string }[]): Promise<CaseResult[]> }
    return await runCases(project.cases)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
