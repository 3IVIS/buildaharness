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

/** Splits on `/` and `\` and knows a drive letter, so a Windows-style `..` is seen as `..`. Output uses forward slashes. */
function normalizePath(path: string): string {
  const drive = /^([A-Za-z]:)[\\/]/.exec(path)
  const absolute = isAbsolute(path)
  const segments: string[] = []
  for (const part of (drive ? path.slice(drive[0].length) : path).split(/[\\/]/)) {
    if (part === '' || part === '.') continue
    if (part !== '..') segments.push(part)
    else if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop()
    else if (!absolute) segments.push('..')
  }
  return (drive ? drive[1] : '') + (absolute ? '/' : '') + segments.join('/')
}

/** `requestedPath` resolved against the root; throws if it escapes. String-only: see assertRealPathInWorkspace for symlinks. */
export function resolveInWorkspace(workspaceRoot: string, requestedPath: string): string {
  const root = normalizePath(workspaceRoot)
  if (workspaceRoot === '') throw new PathOutsideWorkspaceError(requestedPath)
  const resolved = normalizePath(isAbsolute(requestedPath) || root === '' ? requestedPath : `${root}/${requestedPath}`)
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
  const realRoot = await backend.realpath(workspaceRoot).catch(() => workspaceRoot)
  const realTarget = await realpathOfNearestExisting(backend, resolvedPath)
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}/`)) throw new PathOutsideWorkspaceError(resolvedPath)
}

/** A workspace file path in one comparable form: relative to the workspace root, no leading "./" or "/". An absolute path inside the workspace and a relative one name the same file. */
export function workspaceRelative(workspaceRoot: string, requestedPath: string): string {
  const root = workspaceRoot.replace(/\/+$/, '')
  let p = requestedPath.trim()
  if (root && (p === root || p.startsWith(root + '/'))) p = p.slice(root.length)
  return p.replace(/^(\.\/|\/)+/, '').replace(/\/{2,}/g, '/')
}
