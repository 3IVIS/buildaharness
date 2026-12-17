// `bah test`: the project's cases, run with the same code a page runs, against a scripted model: no network, no key.
import { pathToFileURL } from 'node:url'
import { generateProject } from '@buildaharness/app-generator'
import type { Project } from '@buildaharness/project'
import { withBundle } from './bundle.js'

export interface CaseResult {
  name: string
  ok: boolean
  problems: string[]
}

export async function runProjectCases(project: Project, cases: readonly { name: string; text: string }[] = project.cases): Promise<CaseResult[]> {
  if (cases.length === 0) return []
  const files = generateProject(project.design, { cases, target: 'browser' })
  if (!files.some((f) => f.path === 'src/browser-cases.ts')) throw new Error("This project has no cases that can run here (a chat app's cases are not run by bah yet).")
  return withBundle(files, 'src/browser-cases.ts', async (bundle) => {
    const { runCases } = (await import(pathToFileURL(bundle).href)) as { runCases(files: { name: string; text: string }[]): Promise<CaseResult[]> }
    return runCases([...cases])
  })
}

/** The files the design leaves for a person to write. In a run here they are stand-ins, so a case that needs them can fail for that reason. */
export function standInFiles(project: Project): string[] {
  return generateProject(project.design, { cases: project.cases, target: 'browser' }).filter((f) => f.yours).map((f) => f.path)
}
