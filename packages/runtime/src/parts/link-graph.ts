/**
 * Part: typed links between the items of a record (a section rests on another, a claim is backed by a source), generic over the app's link
 * type. Drawing a link by hand (a drawn link is never changed by a model, and drawing one a model only proposed confirms it), the circle
 * check over one kind of link, and the one place a model's proposed link is built (its id, its clamped confidence, its origin). Also the
 * dependencies between the items of a tree (work_tree): a link on a parent means all of its leaves, no link between an item and one above
 * it, no circle among the leaves, what comes before and after, and what can be started now. Pure.
 */
import { nextNumberedId } from './text-store'
import { flattenTree, treeAncestry, type TreeItem } from './work-tree'

export interface LinkEnd {
  type: string
  id: string
}

/** What a link must have; the app's own type adds what it likes. */
export interface GraphLink {
  id: string
  kind: string
  from: LinkEnd
  to: LinkEnd
  origin: string
  confidence?: number
  reason?: string
  at?: string
}

/** A model's number as a confidence between 0 and 1, or undefined when it is not a number. */
export function clampConfidence(value: unknown): number | undefined {
  return typeof value === 'number' ? Math.min(1, Math.max(0, value)) : undefined
}

/** The next free link id: the prefix and the first number above the list's length that no link uses. */
export function nextLinkId(links: readonly { id: string }[], prefix = 'lk'): string {
  return nextNumberedId(links.map((l) => l.id), (n) => `${prefix}${n}`, links.length + 1)
}

/** True when adding a `kind` link from `from` to `to` would make a circle among the links of that kind between items of `type`. */
export function wouldCycle(links: readonly GraphLink[], kind: string, type: string, from: string, to: string): boolean {
  const next = new Map<string, string[]>()
  for (const l of links) if (l.kind === kind && l.from.type === type && l.to.type === type) next.set(l.from.id, [...(next.get(l.from.id) ?? []), l.to.id])
  const seen = new Set<string>()
  const stack = [to]
  while (stack.length > 0) {
    const cur = stack.pop() as string
    if (cur === from) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    stack.push(...(next.get(cur) ?? []))
  }
  return false
}

/** Words the part says to the person; the app's own are passed in. */
export interface DrawMessages {
  self: string
  ends: string
  exists: string
  cycle: string
}

export type DrawResult<L> = { ok: true; links: L[]; link: L } | { ok: false; reason: string }

/**
 * The writer draws a link by hand between two items of `type`. A link already there that was only proposed becomes confirmed (the writer
 * agreeing with it); one that is already confirmed or drawn is refused; a kind in `acyclic` is refused when it would close a circle. A new link
 * is origin `drawn`, so a model can never remove or change it. `make` builds the app's own link from the base.
 */
export function drawLink<L extends GraphLink>(
  links: readonly L[],
  rules: { from: string; to: string; kind: string; type: string; now: string; exists: (id: string) => boolean; acyclic?: string; idPrefix?: string; messages: DrawMessages; make: (base: GraphLink) => L },
): DrawResult<L> {
  const { from, to, kind, type, now, messages } = rules
  if (from === to) return { ok: false, reason: messages.self }
  if (!rules.exists(from) || !rules.exists(to)) return { ok: false, reason: messages.ends }
  const same = links.find((l) => l.kind === kind && l.from.id === from && l.to.id === to)
  if (same?.origin === 'proposed') {
    const link = { ...same, origin: 'confirmed', at: now } as L
    return { ok: true, link, links: links.map((l) => (l.id === same.id ? link : l)) }
  }
  if (same) return { ok: false, reason: messages.exists }
  if (rules.acyclic === kind && wouldCycle(links, kind, type, from, to)) return { ok: false, reason: messages.cycle }
  const link = rules.make({ id: nextLinkId(links, rules.idPrefix), from: { type, id: from }, to: { type, id: to }, kind, origin: 'drawn', at: now })
  return { ok: true, link, links: [...links, link] }
}

/** A link a model proposed: origin `proposed`, the confidence clamped to 0..1 (absent when it was not a number). */
export function proposedLink<L extends GraphLink>(
  links: readonly { id: string }[],
  input: { from: LinkEnd; to: LinkEnd; kind: string; confidence?: unknown; reason?: string; now: string; idPrefix?: string; make: (base: GraphLink) => L },
): L {
  return input.make({ id: nextLinkId(links, input.idPrefix), from: input.from, to: input.to, kind: input.kind, origin: 'proposed', confidence: clampConfidence(input.confidence), reason: input.reason, at: input.now })
}

/** Which of the links are the dependencies: those of `kind` whose two ends are items of `type`. `from` comes before `to`. */
export interface DependencyScope {
  kind: string
  type: string
}

/** One dependency between two leaves, and the link it comes from (where the app keeps its lag or its note). */
export interface LeafDependency {
  from: string
  to: string
  linkId: string
}

/**
 * Why a dependency, or a changed tree, is refused. `circle` lists the leaf ids of the circle, the first one repeated at the end; `linkIds`
 * the links already there that make it.
 */
export type DependencyRefusal =
  | { reason: 'self' | 'no_such_item' }
  | { reason: 'ancestor'; linkId?: string }
  | { reason: 'circle'; circle: string[]; linkIds: string[] }

export type DependencyCheck = { ok: true } | ({ ok: false } & DependencyRefusal)

/** When an item no longer holds others back, and which unfinished items may be started (all of them when `eligible` is absent). */
export interface ReadyRules<T extends TreeItem> {
  finished: (item: T) => boolean
  eligible?: (item: T) => boolean
}

/** The leaves of every item, in reading order; a leaf's is itself. */
function leafMap(items: readonly TreeItem[], above: Ancestry): Map<string, string[]> {
  const order = flattenTree(items).map((e) => e.item)
  const parents = new Set(order.map((i) => i.parentId))
  const leaves = new Map<string, string[]>(order.map((i) => [i.id, []]))
  for (const item of order) {
    if (parents.has(item.id)) continue
    for (const id of [item.id, ...above(item.id)]) leaves.get(id)?.push(item.id)
  }
  return leaves
}

const inScope = (l: GraphLink, scope: DependencyScope): boolean => l.kind === scope.kind && l.from.type === scope.type && l.to.type === scope.type

/** The ids above an item (treeAncestry); made once for a pass over the list, as making it reads the whole list. */
type Ancestry = (id: string) => string[]

const related = (above: Ancestry, a: string, b: string): boolean => above(a).includes(b) || above(b).includes(a)

/**
 * The dependencies between leaves: a link on a parent becomes one from, or to, each of its leaves. A link to an item that is not in the tree,
 * to itself, or between an item and one above it is left out (dependencyProblem reports the last two).
 */
export function leafDependencies(items: readonly TreeItem[], links: readonly GraphLink[], scope: DependencyScope): LeafDependency[] {
  const above = treeAncestry(items)
  return dependenciesAmong(leafMap(items, above), above, links, scope)
}

function dependenciesAmong(leaves: Map<string, string[]>, above: Ancestry, links: readonly GraphLink[], scope: DependencyScope): LeafDependency[] {
  const out: LeafDependency[] = []
  for (const link of links) {
    const { from, to } = { from: link.from.id, to: link.to.id }
    if (!inScope(link, scope) || from === to || related(above, from, to)) continue
    for (const a of leaves.get(from) ?? []) for (const b of leaves.get(to) ?? []) out.push({ from: a, to: b, linkId: link.id })
  }
  return out
}

function outgoing(deps: readonly LeafDependency[]): Map<string, LeafDependency[]> {
  const map = new Map<string, LeafDependency[]>()
  for (const d of deps) {
    const list = map.get(d.from)
    if (list) list.push(d)
    else map.set(d.from, [d])
  }
  return map
}

/** A shortest way along the dependencies from one of `starts` to one of `goals`, or nothing. */
function pathBetween(next: Map<string, LeafDependency[]>, starts: readonly string[], goals: ReadonlySet<string>): LeafDependency[] | undefined {
  const via = new Map<string, LeafDependency | undefined>(starts.map((s) => [s, undefined]))
  const queue = [...via.keys()]
  for (let i = 0; i < queue.length; i++) {
    for (const d of next.get(queue[i]!) ?? []) {
      if (goals.has(d.to)) {
        const path = [d]
        for (let step = via.get(d.from); step; step = via.get(step.from)) path.unshift(step)
        return path
      }
      if (via.has(d.to)) continue
      via.set(d.to, d)
      queue.push(d.to)
    }
  }
  return undefined
}

/**
 * Whether `from` may be made a dependency before `to`. Refused: an item on itself, an unknown item, an item and one above it, and a circle
 * among the leaves. The links given are taken to have no circle yet. A link that is already there is drawLink's to refuse.
 */
export function checkDependency(items: readonly TreeItem[], links: readonly GraphLink[], scope: DependencyScope, from: string, to: string): DependencyCheck {
  if (from === to) return { ok: false, reason: 'self' }
  const above = treeAncestry(items)
  const leaves = leafMap(items, above)
  const before = leaves.get(from)
  const after = leaves.get(to)
  if (!before || !after) return { ok: false, reason: 'no_such_item' }
  if (related(above, from, to)) return { ok: false, reason: 'ancestor' }
  const path = pathBetween(outgoing(dependenciesAmong(leaves, above, links, scope)), after, new Set(before))
  if (!path) return { ok: true }
  const end = path[path.length - 1]!.to
  return { ok: false, reason: 'circle', circle: [end, ...path.map((d) => d.from), end], linkIds: [...new Set(path.map((d) => d.linkId))] }
}

/**
 * The first thing wrong with a tree and its dependencies, or nothing: a link between an item and one above it, or a circle. Ask it about the
 * items after a move, indent, outdent or import, before keeping them.
 */
export function dependencyProblem(items: readonly TreeItem[], links: readonly GraphLink[], scope: DependencyScope): DependencyRefusal | undefined {
  const above = treeAncestry(items)
  for (const l of links) if (inScope(l, scope) && (l.from.id === l.to.id || related(above, l.from.id, l.to.id))) return { reason: 'ancestor', linkId: l.id }
  const next = outgoing(dependenciesAmong(leafMap(items, above), above, links, scope))
  const done = new Set<string>()
  for (const start of next.keys()) {
    if (done.has(start)) continue
    const path: LeafDependency[] = []
    const onPath = new Set([start])
    const stack = [{ id: start, at: 0 }]
    while (stack.length) {
      const top = stack[stack.length - 1]!
      const d = next.get(top.id)?.[top.at++]
      if (!d) {
        done.add(top.id)
        onPath.delete(top.id)
        stack.pop()
        path.pop()
      } else if (onPath.has(d.to)) {
        const around = [...path.slice(stack.findIndex((s) => s.id === d.to)), d]
        return { reason: 'circle', circle: [...around.map((s) => s.from), d.to], linkIds: [...new Set(around.map((s) => s.linkId))] }
      } else if (!done.has(d.to)) {
        path.push(d)
        onPath.add(d.to)
        stack.push({ id: d.to, at: 0 })
      }
    }
  }
  return undefined
}

/** The leaves outside `id` at the other end of a dependency of one of its leaves, in reading order. */
function neighbours(items: readonly TreeItem[], links: readonly GraphLink[], scope: DependencyScope, id: string, here: 'from' | 'to'): string[] {
  const above = treeAncestry(items)
  const leaves = leafMap(items, above)
  const own = new Set(leaves.get(id) ?? [])
  const there = here === 'from' ? 'to' : 'from'
  const found = new Set(dependenciesAmong(leaves, above, links, scope).filter((d) => own.has(d[here]) && !own.has(d[there])).map((d) => d[there]))
  return flattenTree(items).map((e) => e.item.id).filter((i) => found.has(i))
}

/** The leaves that come directly before an item (for a parent: before any of its leaves, from outside it). */
export function dependencyPredecessors(items: readonly TreeItem[], links: readonly GraphLink[], scope: DependencyScope, id: string): string[] {
  return neighbours(items, links, scope, id, 'to')
}

/** The leaves that come directly after an item (for a parent: after any of its leaves, outside it). */
export function dependencySuccessors(items: readonly TreeItem[], links: readonly GraphLink[], scope: DependencyScope, id: string): string[] {
  return neighbours(items, links, scope, id, 'from')
}

/** The leaves that can be started now, in reading order: eligible, not finished, and every direct predecessor finished. */
export function readyItems<T extends TreeItem>(items: readonly T[], links: readonly GraphLink[], scope: DependencyScope, rules: ReadyRules<T>): string[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const held = new Set(leafDependencies(items, links, scope).filter((d) => !rules.finished(byId.get(d.from)!)).map((d) => d.to))
  const parents = new Set(items.map((i) => i.parentId))
  return flattenTree(items)
    .map((e) => e.item)
    .filter((i) => !parents.has(i.id) && !held.has(i.id) && !rules.finished(i) && (rules.eligible?.(i) ?? true))
    .map((i) => i.id)
}
