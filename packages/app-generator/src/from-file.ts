// Reading a design file and its folder of cases from disk, then generating. The one place the generator reads the project's inputs.
import { readFile, readdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { generateProject, type CaseFile, type GenerateOptions, type GeneratedFile } from './generate.js'
import { GeneratorError } from './model.js'

export interface GenerateFromFileResult {
  files: GeneratedFile[]
  /** The id of the app, from the design. */
  id: string
}

export async function generateFromFile(designPath: string, options: Pick<GenerateOptions, 'catalogue'> = {}): Promise<GenerateFromFileResult> {
  let text: string
  try {
    text = await readFile(designPath, 'utf8')
  } catch (e) {
    throw new GeneratorError('The design cannot be read:', [{ path: designPath, message: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'no such file' : String(e) }])
  }
  let design: unknown
  try {
    design = JSON.parse(text)
  } catch (e) {
    throw new GeneratorError('The design is not JSON:', [{ path: designPath, message: e instanceof Error ? e.message : String(e) }])
  }
  const named = (design as { cases?: unknown } | null)?.cases
  const cases: CaseFile[] = []
  if (typeof named === 'string') {
    if (isAbsolute(named) || named.split(/[\\/]/).includes('..')) {
      throw new GeneratorError('The design cannot be used:', [{ path: 'cases', message: `${JSON.stringify(named)} must be a folder next to the design, not an absolute path or one that leaves it` }])
    }
    // `cases` is relative to the project: the folder of the design, or its parent when the design sits in a folder named `design`
    const here = resolve(dirname(designPath))
    const dir = resolve(basename(here) === 'design' ? dirname(here) : here, named)
    let names: string[] = []
    try {
      names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort()
    } catch {
      // generateProject says "no cases were given"
    }
    for (const name of names) cases.push({ name, text: await readFile(join(dir, name), 'utf8') })
  }
  const id = (design as { identity?: { id?: unknown } } | null)?.identity?.id
  return { files: generateProject(design, { ...options, cases }), id: typeof id === 'string' ? id : 'app' }
}
