// Opening a project from the command line: a .bah file, or an unpacked project folder. Nothing is run; a project is read and checked.
import { readFile, stat } from 'node:fs/promises'
import { loadPartCatalogue, openProjectFolder } from '@buildaharness/project/node'
import { readProject, unpackProject, type Project, type ProjectIssue } from '@buildaharness/project'

export type Loaded = { ok: true; project: Project; warnings: ProjectIssue[] } | { ok: false; message: string }

const lines = (issues: ProjectIssue[]): string => issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')

export async function loadProject(path: string): Promise<Loaded> {
  let info
  try {
    info = await stat(path)
  } catch {
    return { ok: false, message: `${path}: no such file or folder` }
  }
  if (info.isDirectory()) {
    const read = await openProjectFolder(path, { catalogue: loadPartCatalogue() })
    return read.ok ? { ok: true, project: read.project, warnings: read.warnings } : { ok: false, message: `${path} is not a readable project:\n${lines(read.issues)}` }
  }
  const unpacked = unpackProject(new Uint8Array(await readFile(path)))
  if (!unpacked.ok) return { ok: false, message: `${path} is not a project file:\n${lines(unpacked.issues)}` }
  const read = readProject(unpacked.files, { catalogue: loadPartCatalogue() })
  return read.ok ? { ok: true, project: read.project, warnings: read.warnings } : { ok: false, message: `${path} is not a readable project:\n${lines(read.issues)}` }
}
