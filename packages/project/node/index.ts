// Folder IO for a project: the Node-only half. Reading never follows a link out of the folder, and writing never writes outside it.
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve, sep } from 'node:path'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import { checkFiles, newFiles, pathProblem, placeOf, readProject, withLimits, type ProjectFiles, type ProjectIssue, type ProjectLimits, type ReadOptions } from '../src/index.js'

export type FolderReadResult = { ok: true; files: ProjectFiles } | { ok: false; issues: ProjectIssue[] }

let provided: PartCatalogue | undefined

/** A packaged program (the standalone `bah`) has no node_modules to read `parts.json` from: it supplies the catalogue it carries. */
export function providePartCatalogue(catalogue: PartCatalogue): void {
  provided = catalogue
}

/** The part descriptions that ship with the node contract (`parts.json`): what a design is checked against. */
export function loadPartCatalogue(): PartCatalogue {
  if (provided) return provided
  const require = createRequire(import.meta.url)
  return require('@buildaharness/nodes/parts.json') as PartCatalogue
}

const TEXT = /\.(json|flowspec|jsonl|md|txt|csv|tsv|html?|css|ya?ml|xml)$/i
const isTextPath = (path: string): boolean => placeOf(path) !== 'asset' || TEXT.test(path)

/** All the files under a folder, as a files map. Text files as strings, assets as bytes. A link, a device or a file over the limits is refused, not followed. */
export async function readProjectFolder(root: string, limitsIn?: Partial<ProjectLimits>): Promise<FolderReadResult> {
  const limits = withLimits(limitsIn)
  const base = resolve(root)
  const files = newFiles()
  const issues: ProjectIssue[] = []
  let count = 0
  let total = 0
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > limits.maxDepth) {
      issues.push({ path: dir.slice(base.length + 1), message: `is nested more than ${limits.maxDepth} folders deep` })
      return
    }
    for (const entry of (await readdir(dir)).sort()) {
      const full = join(dir, entry)
      const rel = full.slice(base.length + 1).split(sep).join('/')
      const info = await lstat(full)
      if (info.isSymbolicLink()) {
        issues.push({ path: rel, message: 'is a link. A project holds real files only' })
      } else if (info.isDirectory()) {
        await visit(full, depth + 1)
      } else if (info.isFile()) {
        count++
        if (count > limits.maxFiles) {
          issues.push({ path: 'project', message: `has more than ${limits.maxFiles} files` })
          return
        }
        total += info.size
        if (info.size > limits.maxFileBytes || total > limits.maxTotalBytes) {
          issues.push({ path: rel, message: 'is too large (or makes the project too large)' })
          return
        }
        const problem = pathProblem(rel, limits)
        if (problem) {
          issues.push({ path: rel, message: problem })
          continue
        }
        const bytes = await readFile(full)
        files[rel] = isTextPath(rel) ? bytes.toString('utf8') : new Uint8Array(bytes)
      } else {
        issues.push({ path: rel, message: 'is not a plain file' })
      }
    }
  }
  try {
    const info = await lstat(base)
    if (!info.isDirectory()) return { ok: false, issues: [{ path: root, message: 'is not a folder' }] }
    await visit(base, 1)
  } catch (e) {
    return { ok: false, issues: [{ path: root, message: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'does not exist' : `cannot be read (${e instanceof Error ? e.message : 'unreadable'})` }] }
  }
  if (issues.length) return { ok: false, issues }
  return { ok: true, files }
}

/** Reads a folder, then checks it as a project (the part descriptions are loaded unless given). */
export async function openProjectFolder(root: string, options: ReadOptions = {}) {
  const folder = await readProjectFolder(root, options.limits)
  if (!folder.ok) return folder
  return readProject(folder.files, { catalogue: loadPartCatalogue(), ...options })
}

/**
 * Writes the project's files under `root` (made if need be). Refuses a project that does not check (the same structural rules as a
 * read), and a path that would land outside `root`. With `clean`, files of an earlier version of the project that the new one does
 * not have are removed first, but only inside the places a project has.
 */
export async function writeProjectFolder(root: string, files: ProjectFiles, options: { clean?: boolean; limits?: Partial<ProjectLimits> } = {}): Promise<{ ok: true } | { ok: false; issues: ProjectIssue[] }> {
  const structural = checkFiles(files, options.limits)
  if (structural.length) return { ok: false, issues: structural }
  const base = resolve(root)
  if (options.clean) {
    const existing = await readProjectFolder(base, options.limits).catch(() => null)
    if (existing?.ok) for (const path of Object.keys(existing.files)) if (!(path in files) && placeOf(path) !== null) await rm(join(base, path), { force: true })
  }
  for (const [path, file] of Object.entries(files)) {
    const target = resolve(base, path)
    if (!target.startsWith(base + sep)) return { ok: false, issues: [{ path, message: 'would be written outside the project folder' }] }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, file)
  }
  return { ok: true }
}
