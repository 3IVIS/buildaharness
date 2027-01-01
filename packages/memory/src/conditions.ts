// Conditions on a memory (blueprint section 3): project and place are matched by name, the others by meaning.
import { cosine } from './entry.js'
import { words } from './text.js'
import type { Condition, Embedder } from './types.js'

export const FACETS = ['place', 'activity', 'role', 'audience'] as const
const PROJECT = 'project'

export const written = (c: Condition): string => `${c.facet}:${c.name.trim()}`

export function read(condition: string): { facet: string; name: string } {
  const colon = condition.indexOf(':')
  const facet = condition.slice(0, colon)
  // Anything else, a path with a colon included, is a project.
  return colon > 0 && (FACETS as readonly string[]).includes(facet) ? { facet, name: condition.slice(colon + 1) } : { facet: PROJECT, name: condition }
}

const same = (a: string, b: string): boolean => words(a).join(' ') === words(b).join(' ')

function byFacet(conditions: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const { facet, name } of conditions.map(read)) out.set(facet, [...(out.get(facet) ?? []), name])
  return out
}

/** The request's own conditions, in the written form. */
export function situation(project: string | undefined, context: readonly Condition[] | undefined): string[] {
  return [...(project === undefined ? [] : [project]), ...(context ?? []).map(written)]
}

/** Whether two claims could hold at once somewhere: false only when they name different places or projects. */
export function mayBothApply(a: readonly string[], b: readonly string[]): boolean {
  const theirs = byFacet(b)
  for (const [facet, names] of byFacet(a)) {
    const others = theirs.get(facet)
    if ((facet === PROJECT || facet === 'place') && others && !names.some((n) => others.some((o) => same(n, o)))) return false
  }
  return true
}

/**
 * Whether a memory's conditions hold in the situation. A facet the host says nothing about is taken to hold: the
 * condition is shown with the memory. Activity, role and audience are compared by meaning when there is an embedder.
 */
export async function applies(conditions: readonly string[], now: readonly string[], embedder?: Embedder): Promise<boolean> {
  const here = byFacet(now)
  for (const [facet, names] of byFacet(conditions)) {
    const given = here.get(facet)
    if (!given) continue
    if (names.some((n) => given.some((g) => same(n, g)))) continue
    if (facet === PROJECT || facet === 'place' || !embedder) return false
    const vectors = await embedder.embed([...names, ...given])
    const close = vectors.slice(0, names.length).some((a) => vectors.slice(names.length).some((b) => cosine(a, b) >= (embedder.minSimilarity ?? 0.5)))
    if (!close) return false
  }
  return true
}
