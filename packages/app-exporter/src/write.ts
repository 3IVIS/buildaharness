// Writing an export to disk. The exporter writes only into an empty or missing folder, has no overwrite flag, and reads nothing from it.
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { ExportError } from './errors.js'
import type { ExportFile } from './export.js'

export async function writeExport(files: readonly ExportFile[], out: string): Promise<void> {
  const root = resolve(out)
  let existing: string[] = []
  try {
    existing = await readdir(root)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new ExportError('The output folder cannot be used:', [{ path: out, message: (e as Error).message }])
  }
  if (existing.length) throw new ExportError('The output folder cannot be used:', [{ path: out, message: 'is not empty. Nothing is ever overwritten: choose a new or empty folder.' }])
  // every path stays inside the folder
  for (const f of files) {
    const rel = relative(root, resolve(root, f.path))
    if (rel.startsWith('..') || isAbsolute(rel)) throw new ExportError('The export cannot be written:', [{ path: f.path, message: 'leaves the output folder' }])
  }
  for (const f of files) {
    const target = join(root, f.path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, f.content, { flag: 'wx' })
  }
}
