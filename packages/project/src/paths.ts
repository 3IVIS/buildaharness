// The files a project may contain, and the rules for their names and sizes. Pure: no node:* and no DOM imports.

/** One file of a project: text, or bytes (an asset, or a file read from an archive that has not been decoded). */
export type ProjectFile = string | Uint8Array

/** The project as an in-memory map of path (always with `/`, relative to the project's root) to contents. */
export type ProjectFiles = Record<string, ProjectFile>

export interface ProjectLimits {
  /** Most files in one project (and in one archive). */
  maxFiles: number
  /** Largest single file, in bytes after unpacking. */
  maxFileBytes: number
  /** Everything together, in bytes after unpacking. */
  maxTotalBytes: number
  /** Largest `.bah` file that is opened at all, in bytes. */
  maxArchiveBytes: number
  /** Longest path, in characters. */
  maxPathChars: number
  /** Most folders in a path. */
  maxDepth: number
  /** Largest JSON file the loader parses, in bytes (parsing is where a hostile file costs the most). */
  maxJsonBytes: number
}

export const DEFAULT_LIMITS: Readonly<ProjectLimits> = Object.freeze({
  maxFiles: 2000,
  maxFileBytes: 32 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024,
  maxArchiveBytes: 128 * 1024 * 1024,
  maxPathChars: 200,
  maxDepth: 8,
  maxJsonBytes: 8 * 1024 * 1024,
})

export function withLimits(limits?: Partial<ProjectLimits>): ProjectLimits {
  return { ...DEFAULT_LIMITS, ...limits }
}

export const MANIFEST_PATH = 'project.json'
export const SETTINGS_PATH = 'settings.json'

/** A folder or file name: starts with a letter or digit, then letters, digits, dot, dash, underscore, space; no trailing dot or space. */
const SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$/

/** What is wrong with the path itself, or null. Says nothing about whether a project may contain it (see `placeOf`). */
export function pathProblem(path: string, limits: ProjectLimits = DEFAULT_LIMITS): string | null {
  if (path.length === 0) return 'is empty'
  if (path.length > limits.maxPathChars) return `is longer than ${limits.maxPathChars} characters`
  if (path.includes('\\')) return 'uses a backslash; paths use /'
  if (path.startsWith('/')) return 'is absolute'
  if (path.endsWith('/')) return 'is a folder, not a file'
  const parts = path.split('/')
  if (parts.length > limits.maxDepth) return `is nested more than ${limits.maxDepth} folders deep`
  for (const part of parts) {
    if (part === '..') return 'leaves the project (..)'
    if (part === '.' || part === '') return 'has an empty or . part'
    if (!SEGMENT.test(part)) return `has a part that is not a plain name (${JSON.stringify(part.slice(0, 40))}): letters, digits, . - _ and spaces only, starting with a letter or digit`
  }
  return null
}

export type Place = 'manifest' | 'settings' | 'design' | 'flow' | 'case' | 'asset' | 'history'

const DESIGN = /^design\/[A-Za-z0-9][A-Za-z0-9_-]*\.app\.json$/
const FLOW = /^flows\/[A-Za-z0-9][A-Za-z0-9_-]*\.flowspec$/
const CASE = /^cases\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/

/** Which part of the project a path belongs to, or null when a project may not contain it. The set is closed. */
export function placeOf(path: string): Place | null {
  if (path === MANIFEST_PATH) return 'manifest'
  if (path === SETTINGS_PATH) return 'settings'
  if (DESIGN.test(path)) return 'design'
  if (FLOW.test(path)) return 'flow'
  if (CASE.test(path)) return 'case'
  if (path.startsWith('assets/') && path.length > 'assets/'.length) return 'asset'
  if (path.startsWith('history/') && path.length > 'history/'.length) return 'history'
  return null
}

/** The closed list, for messages. */
export const ALLOWED_PLACES =
  'project.json, settings.json, design/<name>.app.json, flows/<name>.flowspec, cases/<name>.json, assets/..., history/...'

export function byteLength(file: ProjectFile): number {
  return typeof file === 'string' ? new TextEncoder().encode(file).length : file.length
}

export function toBytes(file: ProjectFile): Uint8Array {
  return typeof file === 'string' ? new TextEncoder().encode(file) : file
}

/** The text of a file, or null when its bytes are not valid UTF-8. A leading byte-order mark is dropped. */
export function toText(file: ProjectFile): string | null {
  if (typeof file === 'string') return file.charCodeAt(0) === 0xfeff ? file.slice(1) : file
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(file)
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  } catch {
    return null
  }
}

/** A fresh files map with no inherited keys (a path such as `__proto__` is then only a path). */
export function newFiles(): ProjectFiles {
  return Object.create(null) as ProjectFiles
}
