// `bah doctor`: whether this machine can run bah, said in plain lines. It checks only this machine: nothing is sent anywhere, and no key
// is read or shown (it only says whether the usual key variables are set).
import { access, constants, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface Check {
  name: string
  ok: boolean
  detail: string
  /** Not a fault: something worth knowing, shown as a note rather than a failure. */
  advice?: true
}

const KEY_VARIABLES = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'DEEPSEEK_API_KEY']

export async function doctor(env: NodeJS.ProcessEnv = process.env, nodeVersion: string = process.versions.node): Promise<Check[]> {
  const checks: Check[] = []
  // the standalone binary carries its libraries inside it (the cache folder it unpacked them to is named in BAH_STANDALONE)
  const standalone = env.BAH_STANDALONE !== undefined
  const major = Number(nodeVersion.split('.')[0])
  checks.push({ name: 'Node.js', ok: major >= 20, detail: major >= 20 ? `version ${nodeVersion}${standalone ? ' (built into this program)' : ''}` : `version ${nodeVersion}: bah needs Node.js 20 or newer` })
  try {
    const dir = await mkdtemp(join(tmpdir(), 'bah-doctor-'))
    await writeFile(join(dir, 'probe'), 'x')
    await access(join(dir, 'probe'), constants.R_OK)
    await rm(dir, { recursive: true, force: true })
    checks.push({ name: 'Temporary folder', ok: true, detail: `${tmpdir()} is writable` })
  } catch (e) {
    checks.push({ name: 'Temporary folder', ok: false, detail: `${tmpdir()} cannot be written: ${e instanceof Error ? e.message : String(e)}` })
  }
  try {
    await import('esbuild')
    checks.push({ name: 'Bundler (esbuild)', ok: true, detail: 'loads' })
  } catch (e) {
    checks.push({ name: 'Bundler (esbuild)', ok: false, detail: `does not load: ${e instanceof Error ? e.message : String(e)}` })
  }
  for (const lib of ['@buildaharness/runtime', '@buildaharness/app-generator', '@buildaharness/project']) {
    if (standalone) {
      checks.push({ name: lib, ok: true, detail: 'built into this program' })
      continue
    }
    try {
      await import(lib)
      checks.push({ name: lib, ok: true, detail: 'loads' })
    } catch (e) {
      checks.push({ name: lib, ok: false, detail: `does not load: ${e instanceof Error ? e.message : String(e)}` })
    }
  }
  const set = KEY_VARIABLES.filter((k) => (env[k] ?? '') !== '')
  checks.push({ name: 'Model key', ok: set.length > 0, ...(set.length > 0 ? {} : { advice: true as const }), detail: set.length > 0 ? `${set.join(', ')} set (value not shown)` : `none of ${KEY_VARIABLES.join(', ')} is set: bah run needs one for apps that call a model; bah test and bah inspect do not` })
  return checks
}

export function formatChecks(checks: readonly Check[]): string {
  return checks.map((c) => `${c.ok ? 'ok  ' : c.advice ? 'note' : 'FAIL'}  ${c.name}: ${c.detail}`).join('\n')
}
