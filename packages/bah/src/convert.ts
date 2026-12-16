// `bah pack` and `bah unpack`: a project folder to one .bah file and back. Nothing is overwritten.
import { access, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { BAH_EXTENSION, packProject, unpackProject, type ProjectIssue } from '@buildaharness/project'
import { loadPartCatalogue, readProjectFolder, writeProjectFolder } from '@buildaharness/project/node'

export type Converted = { ok: true; message: string } | { ok: false; message: string }

const lines = (issues: ProjectIssue[]): string => issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')
const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false)

export async function packFolder(folder: string, out?: string): Promise<Converted> {
  const target = resolve(out ?? `${basename(resolve(folder))}${BAH_EXTENSION}`)
  if (await exists(target)) return { ok: false, message: `${target} already exists; bah never overwrites. Choose another name with --out.` }
  const read = await readProjectFolder(folder)
  if (!read.ok) return { ok: false, message: `${folder} cannot be read as a project:\n${lines(read.issues)}` }
  const packed = packProject(read.files, { catalogue: loadPartCatalogue() })
  if (!packed.ok) return { ok: false, message: `${folder} is not a valid project:\n${lines(packed.issues)}` }
  await writeFile(target, packed.bytes, { flag: 'wx' })
  return { ok: true, message: `Wrote ${target} (${packed.bytes.byteLength} bytes).` }
}

export async function unpackFile(file: string, folder: string): Promise<Converted> {
  const target = resolve(folder)
  if ((await exists(target)) && (await readdir(target)).length > 0) return { ok: false, message: `${target} is not empty; bah never overwrites. Choose a new or empty folder.` }
  const unpacked = unpackProject(new Uint8Array(await readFile(file)))
  if (!unpacked.ok) return { ok: false, message: `${file} is not a project file:\n${lines(unpacked.issues)}` }
  const written = await writeProjectFolder(target, unpacked.files)
  if (!written.ok) return { ok: false, message: `${file} cannot be written as a folder:\n${lines(written.issues)}` }
  return { ok: true, message: `Wrote the project to ${target}.` }
}
