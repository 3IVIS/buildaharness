// Shared by the tests: the example designs, a small project made by hand, and a zip made by hand for the hostile cases.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { loadPartCatalogue } from '../node/index.js'
import { newFiles, projectFromDesign, type ProjectFiles } from '../src/index.js'

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const EXAMPLES = join(REPO, 'packages/app-generator/examples')
export const catalogue = loadPartCatalogue()

export interface Example {
  name: string
  designFile: string
  design: Record<string, any>
  cases: { name: string; text: string }[]
  /** Hand-written module bodies the example ships beside its design, by file name. */
  filled: Record<string, string>
}

export function examples(): Example[] {
  return readdirSync(EXAMPLES)
    .sort()
    .map((name) => {
      const dir = join(EXAMPLES, name)
      const designFile = readdirSync(join(dir, 'design')).find((f) => f.endsWith('.app.json'))!
      const casesDir = join(dir, 'cases')
      const cases = readdirSync(casesDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => ({ name: f, text: readFileSync(join(casesDir, f), 'utf8') }))
      const filled: Record<string, string> = {}
      for (const f of readdirSync(dir)) if (f.endsWith('.filled.txt')) filled[f] = readFileSync(join(dir, f), 'utf8')
      return { name, designFile, design: JSON.parse(readFileSync(join(dir, 'design', designFile), 'utf8')), cases, filled }
    })
}

/** A small valid project (the notes example). */
export function smallProject(): ProjectFiles {
  const e = examples().find((x) => x.name === 'notes')!
  return projectFromDesign(e.design, { cases: e.cases.slice(0, 2), extra: { 'assets/sample.txt': 'a sample note\n', 'assets/pic.bin': new Uint8Array([0, 1, 2, 255, 254]) } })
}

/** A zip with exactly these entries (name to bytes), as an attacker would write one. */
export function zipOf(entries: Record<string, Uint8Array | string>): Uint8Array {
  const z: Record<string, Uint8Array> = {}
  for (const [k, v] of Object.entries(entries)) Object.defineProperty(z, k, { value: typeof v === 'string' ? new TextEncoder().encode(v) : v, enumerable: true })
  return zipSync(z)
}

export const text = (f: string | Uint8Array | undefined): string => (typeof f === 'string' ? f : new TextDecoder().decode(f))

export function clone(files: ProjectFiles): ProjectFiles {
  return Object.assign(newFiles(), files)
}
