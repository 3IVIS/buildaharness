// Conditions on a memory (blueprint section 3): project and place are matched by name, the others by meaning.
import { cosine } from './entry.js';
import { words } from './text.js';
export const FACETS = ['place', 'activity', 'role', 'audience'];
const PROJECT = 'project';
export const written = (c) => `${c.facet}:${c.name.trim()}`;
export function read(condition) {
    const colon = condition.indexOf(':');
    const facet = condition.slice(0, colon);
    // Anything else, a path with a colon included, is a project.
    return colon > 0 && FACETS.includes(facet) ? { facet, name: condition.slice(colon + 1) } : { facet: PROJECT, name: condition };
}
const same = (a, b) => words(a).join(' ') === words(b).join(' ');
function byFacet(conditions) {
    const out = new Map();
    for (const { facet, name } of conditions.map(read))
        out.set(facet, [...(out.get(facet) ?? []), name]);
    return out;
}
/** The request's own conditions, in the written form. */
export function situation(project, context) {
    return [...(project === undefined ? [] : [project]), ...(context ?? []).map(written)];
}
/** Whether two claims could hold at once somewhere: false only when they name different places or projects. */
export function mayBothApply(a, b) {
    const theirs = byFacet(b);
    for (const [facet, names] of byFacet(a)) {
        const others = theirs.get(facet);
        if ((facet === PROJECT || facet === 'place') && others && !names.some((n) => others.some((o) => same(n, o))))
            return false;
    }
    return true;
}
/**
 * Whether a memory's conditions hold in the situation. A facet the host says nothing about is taken to hold: the
 * condition is shown with the memory. Activity, role and audience are compared by meaning when there is an embedder.
 */
export async function applies(conditions, now, embedder) {
    const here = byFacet(now);
    for (const [facet, names] of byFacet(conditions)) {
        const given = here.get(facet);
        if (!given)
            continue;
        if (names.some((n) => given.some((g) => same(n, g))))
            continue;
        if (facet === PROJECT || facet === 'place' || !embedder)
            return false;
        const vectors = await embedder.embed([...names, ...given]);
        const close = vectors.slice(0, names.length).some((a) => vectors.slice(names.length).some((b) => cosine(a, b) >= (embedder.minSimilarity ?? 0.5)));
        if (!close)
            return false;
    }
    return true;
}
