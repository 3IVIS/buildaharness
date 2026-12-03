/**
 * Surfaces a suggestion may change, and the checks that keep a suggestion inside them. The data (which surfaces exist,
 * which paths are the kernel, which keys of a core file are open) is the app's; the checks are generic: a capability
 * grant (a change may use only the scopes its surface declares), a value check against the surface's schema, a kernel
 * path match (directory prefix with a trailing `/`, suffix with a leading `*`, otherwise exact; no regular
 * expressions), the registry overlap check, and the allowlist of core keys.
 *
 * Nothing here sends, collects or stores anything: consent, what is collected and the send are separate parts of an
 * app and stay off unless the user turns them on.
 */

export interface SurfaceValueSchema {
  kind: 'boolean' | 'number' | 'string' | 'enum'
  values?: readonly string[]
  min?: number
  max?: number
}

/** The parts of a surface the checks read. An app's own surface type may carry more. */
export interface SurfaceLike {
  id: string
  scope: readonly string[]
  valueSchema: SurfaceValueSchema
  path?: string
}

export type GrantCheck = { ok: true } | { ok: false; reason: string }

/** A change may only use the scopes its surface declares; a need beyond that is rejected. */
export function checkCapabilityGrant(surface: Pick<SurfaceLike, 'id' | 'scope'>, needed: readonly string[]): GrantCheck {
  const extra = needed.filter((n) => !surface.scope.includes(n))
  return extra.length === 0 ? { ok: true } : { ok: false, reason: `capability beyond grant for ${surface.id}: ${extra.join(', ')}` }
}

/** Validate a value against a surface's value schema. */
export function checkSurfaceValue(surface: Pick<SurfaceLike, 'valueSchema'>, value: unknown): GrantCheck {
  const s = surface.valueSchema
  if (s.kind === 'boolean') return typeof value === 'boolean' ? { ok: true } : { ok: false, reason: 'expected boolean' }
  if (s.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: 'expected finite number' }
    if (s.min !== undefined && value < s.min) return { ok: false, reason: `below minimum ${s.min}` }
    if (s.max !== undefined && value > s.max) return { ok: false, reason: `above maximum ${s.max}` }
    return { ok: true }
  }
  if (s.kind === 'enum') return typeof value === 'string' && (s.values ?? []).includes(value) ? { ok: true } : { ok: false, reason: 'not an allowed value' }
  return typeof value === 'string' ? { ok: true } : { ok: false, reason: 'expected string' }
}

/** Whether `key` is one of the keys of a core file that surfaces may touch. Every other key is frozen. */
export function isCoreKeyAllowed(allowlist: readonly string[], key: string): boolean {
  return allowlist.includes(key)
}

function matchesPattern(path: string, pattern: string): boolean {
  if (pattern.endsWith('/')) return path.startsWith(pattern)
  if (pattern.startsWith('*')) return path.endsWith(pattern.slice(1))
  return path === pattern
}

/** True when `path` (repo-relative, forward slashes) is on the kernel list, optionally extended by a private list. */
export function isKernelPathIn(kernelPaths: readonly string[], path: string, extra: readonly string[] = []): boolean {
  const p = path.replace(/^\.\//, '')
  return kernelPaths.some((k) => matchesPattern(p, k)) || extra.some((k) => matchesPattern(p, k))
}

/** The registered surfaces whose path is a kernel path; a sound registry has none. */
export function kernelOverlapsIn<S extends Pick<SurfaceLike, 'path'>>(registry: readonly S[], kernelPaths: readonly string[], extra: readonly string[] = []): S[] {
  return registry.filter((s) => s.path !== undefined && isKernelPathIn(kernelPaths, s.path, extra))
}

export function findSurfaceIn<S extends Pick<SurfaceLike, 'id'>>(registry: readonly S[], id: string): S | undefined {
  return registry.find((s) => s.id === id)
}
