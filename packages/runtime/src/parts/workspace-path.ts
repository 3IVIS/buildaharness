// Keeping a path inside a workspace folder. Browser-safe: strings, plus the injected backend's `realpath`.
import type { FsBackend } from '../memory/fs-backend'

/** Thrown instead of returning a falsy value, so a caller cannot proceed past a rejected path by accident. */
export class PathOutsideWorkspaceError extends Error {
  constructor(public readonly requestedPath: string) {
    super(`Path "${requestedPath}" resolves outside the workspace root.`)
    this.name = 'PathOutsideWorkspaceError'
  }
}

const isAbsolute = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/') || path.startsWith('\\')

/** A path that Windows wrote: a drive letter or a leading backslash pair. On other systems a backslash is part of a file name. */
const isWindowsPath = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')

/**
 * What `realpath` returned, in one form that can be compared with `===` and `startsWith(`${folder}/`)`: a Windows path
 * with forward slashes and without the `\\?\` prefix a canonical path may carry. Any other path is left as it is.
 * A trailing slash is dropped.
 */
export function comparableRealPath(path: string): string {
  if (!isWindowsPath(path)) return path.replace(/\/$/, '')
  const plain = path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[A-Za-z]:)/, '')
  return plain.replace(/\\/g, '/').replace(/\/$/, '')
}

/** Splits on `/` and `\` and knows a drive letter, so a Windows-style `..` is seen as `..`. Output uses forward slashes. */
function normalizePath(path: string, share = false): string {
  const drive = /^([A-Za-z]:)[\\/]/.exec(path)
  const absolute = isAbsolute(path)
  const segments: string[] = []
  for (const part of (drive ? path.slice(drive[0].length) : path).split(/[\\/]/)) {
    if (part === '' || part === '.') continue
    if (part !== '..') segments.push(part)
    else if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop()
    else if (!absolute) segments.push('..')
  }
  // A network share keeps its two leading slashes: with one it would name a folder on the current drive.
  const lead = !absolute ? '' : path.startsWith('\\\\') || (share && path.startsWith('//')) ? '//' : '/'
  return (drive ? drive[1] : '') + lead + segments.join('/')
}

/** `requestedPath` resolved against the root; throws if it escapes. String-only: see assertRealPathInWorkspace for symlinks. */
export function resolveInWorkspace(workspaceRoot: string, requestedPath: string): string {
  const share = /^(\\\\|\/\/)/.test(workspaceRoot)
  const root = normalizePath(workspaceRoot, share)
  if (workspaceRoot === '') throw new PathOutsideWorkspaceError(requestedPath)
  const resolved = normalizePath(isAbsolute(requestedPath) || root === '' ? requestedPath : `${root}/${requestedPath}`, share)
  const climbs = (p: string): boolean => p === '..' || p.startsWith('../')
  // A root of "." (or "./"): anything relative that does not climb out of it.
  if (root === '') {
    if (isAbsolute(requestedPath) || climbs(resolved)) throw new PathOutsideWorkspaceError(requestedPath)
    return resolved || '.'
  }
  // A root that itself starts with "..": what follows it must not climb further.
  if (resolved !== root && !(resolved.startsWith(`${root}/`) && !climbs(resolved.slice(root.length + 1)))) throw new PathOutsideWorkspaceError(requestedPath)
  return resolved
}

async function realpathOfNearestExisting(backend: FsBackend, path: string): Promise<string> {
  try {
    return await backend.realpath!(path)
  } catch {
    const slash = path.lastIndexOf('/')
    // A relative path with no folder part sits in the current one.
    const parent = slash < 0 ? '.' : path.slice(0, slash) || '/'
    if (parent === path) return path
    // Something is there but cannot be followed (a link to a missing target): where it leads is unknown, so refuse.
    const entries = await backend.readDir(parent).catch((): string[] => [])
    if (entries.includes(path.slice(path.lastIndexOf('/') + 1))) throw new PathOutsideWorkspaceError(path)
    return `${await realpathOfNearestExisting(backend, parent)}/${path.slice(slash + 1)}`.replace(/^\/\//, '/')
  }
}

/** Follows symlinks on the nearest existing ancestor and checks it is still inside. Does nothing on a backend without `realpath`. */
export async function assertRealPathInWorkspace(backend: FsBackend, workspaceRoot: string, resolvedPath: string): Promise<void> {
  if (!backend.realpath) return
  const realRoot = comparableRealPath(await backend.realpath(workspaceRoot).catch(() => workspaceRoot))
  const realTarget = comparableRealPath(await realpathOfNearestExisting(backend, resolvedPath))
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}/`)) throw new PathOutsideWorkspaceError(resolvedPath)
}

/** A workspace file path in one comparable form: relative to the workspace root, no leading "./" or "/". An absolute path inside the workspace and a relative one name the same file. */
export function workspaceRelative(workspaceRoot: string, requestedPath: string): string {
  const windows = isWindowsPath(workspaceRoot)
  const slashes = (path: string): string => (windows ? path.replace(/\\/g, '/') : path)
  const root = slashes(workspaceRoot).replace(/\/+$/, '')
  let p = slashes(requestedPath.trim())
  if (root && (p === root || p.startsWith(root + '/'))) p = p.slice(root.length)
  return p.replace(/^(\.\/|\/)+/, '').replace(/\/{2,}/g, '/')
}
