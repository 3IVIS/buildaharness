// `bah run`: the project's app on this machine, as its own command line: real folders, the model key from the environment, approvals
// asked at the terminal. The generated command line (the node target) is bundled and started with the arguments given; its output
// and exit code are bah's.
import { spawn } from 'node:child_process'
import { generateProject } from '@buildaharness/app-generator'
import type { Project } from '@buildaharness/project'
import { withBundle } from './bundle.js'
import { withProjectSettings } from './project-settings.js'

/** The first argument that makes the standalone binary run a bundled app instead of the command line. */
export const RUN_BUNDLE_FLAG = '--bah-run-bundle'

export async function runProjectApp(project: Project, args: readonly string[]): Promise<number> {
  const files = generateProject(withProjectSettings(project), { cases: project.cases, target: 'node' })
  return withBundle(files, 'src/main.ts', (bundle) => new Promise<number>((resolve, reject) => {
    // inside the standalone binary process.execPath is bah itself, not Node: it is asked to run the bundle (see bin.ts)
    const standalone = process.env.BAH_STANDALONE !== undefined
    const child = spawn(process.execPath, standalone ? [RUN_BUNDLE_FLAG, bundle, ...args] : [bundle, ...args], { stdio: 'inherit', env: process.env })
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
  }))
}
