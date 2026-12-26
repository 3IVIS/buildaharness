// The dependency functions read the tree once per pass. These hold them to the plain, slow reading of the same rules on random trees,
// and count the reads so that a map built per call does not come back.
import { describe, expect, it } from 'vitest'
import { checkDependency, dependencyPredecessors, dependencyProblem, dependencySuccessors, leafDependencies, type DependencyScope, type GraphLink, type LeafDependency } from './link-graph'
import { flattenTree, treeAncestors, type TreeItem } from './work-tree'

const scope: DependencyScope = { kind: 'depends', type: 'task' }
const link = (id: string, from: string, to: string): GraphLink => ({ id, kind: 'depends', from: { type: 'task', id: from }, to: { type: 'task', id: to }, origin: 'drawn' })

function random(seed: number): () => number {
  return () => (seed = (Math.imul(seed, 48271) >>> 0) % 2147483647) / 2147483647
}
function plan(seed: number): { items: TreeItem[]; links: GraphLink[] } {
  const next = random(seed)
  const pick = (n: number): number => Math.min(n - 1, Math.floor(next() * n))
  const items: TreeItem[] = []
  for (let i = 0; i < 2 + pick(14); i++) items.push({ id: `t${i}`, order: i, ...(i > 0 && next() < 0.6 ? { parentId: `t${pick(i)}` } : {}) })
  // some ends name no task, some links circle or join a task to one above it
  const links = Array.from({ length: pick(10) }, (_, i) => link(`l${i}`, `t${pick(items.length + 1)}`, `t${pick(items.length + 1)}`))
  return { items, links }
}

const related = (items: TreeItem[], a: string, b: string): boolean => treeAncestors(items, a).includes(b) || treeAncestors(items, b).includes(a)
function slowLeaves(items: TreeItem[], id: string): string[] {
  const order = flattenTree(items).map((e) => e.item.id)
  return order.filter((leaf) => !items.some((i) => i.parentId === leaf) && (leaf === id || treeAncestors(items, leaf).includes(id)))
}
function slowDependencies(items: TreeItem[], links: GraphLink[]): LeafDependency[] {
  return links.flatMap((l) => (l.from.id === l.to.id || related(items, l.from.id, l.to.id) ? [] : slowLeaves(items, l.from.id).flatMap((from) => slowLeaves(items, l.to.id).map((to) => ({ from, to, linkId: l.id })))))
}
function reaches(deps: LeafDependency[], from: string, goal: string, seen = new Set<string>()): boolean {
  return deps.some((d) => d.from === from && (d.to === goal || (!seen.has(d.to) && !!seen.add(d.to) && reaches(deps, d.to, goal, seen))))
}

describe('dependencies over random trees', () => {
  it('match the plain reading of the rules', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { items, links } = plan(seed)
      const deps = slowDependencies(items, links)
      expect(leafDependencies(items, links, scope)).toEqual(deps)
      const above = links.find((l) => l.from.id === l.to.id || related(items, l.from.id, l.to.id))
      const problem = dependencyProblem(items, links, scope)
      if (above) expect(problem).toEqual({ reason: 'ancestor', linkId: above.id })
      else {
        expect(problem?.reason).toBe(deps.some((d) => reaches(deps, d.from, d.from)) ? 'circle' : undefined)
        if (problem?.reason === 'circle') problem.circle.slice(1).forEach((to, i) => expect(deps.some((d) => d.from === problem.circle[i] && d.to === to)).toBe(true))
      }
      for (const { id } of items) {
        const own = new Set(slowLeaves(items, id))
        const order = flattenTree(items).map((e) => e.item.id)
        const before = new Set(deps.filter((d) => own.has(d.to) && !own.has(d.from)).map((d) => d.from))
        const after = new Set(deps.filter((d) => own.has(d.from) && !own.has(d.to)).map((d) => d.to))
        expect(dependencyPredecessors(items, links, scope, id)).toEqual(order.filter((i) => before.has(i)))
        expect(dependencySuccessors(items, links, scope, id)).toEqual(order.filter((i) => after.has(i)))
        const other = items[seed % items.length]!.id
        if (id !== other && !problem && !related(items, id, other)) {
          const circle = slowLeaves(items, other).some((a) => slowLeaves(items, id).some((b) => reaches(deps, a, b)))
          expect(checkDependency(items, links, scope, id, other).ok).toBe(!circle)
        }
      }
    }
  })

  it('reads each task a few times, however many tasks and links there are', () => {
    let reads = 0
    const items = Array.from({ length: 500 }, (_, i) => {
      const parentId = i % 11 === 0 ? undefined : `t${i - (i % 11)}`
      return { order: i, parentId, get id() { reads++; return `t${i}` } }
    })
    const links = items.flatMap((t, i) => (i % 11 > 1 ? [link(`l${i}`, `t${i - 1}`, t.id)] : []))
    for (const run of [() => leafDependencies(items, links, scope), () => dependencyProblem(items, links, scope), () => checkDependency(items, links, scope, 't1', 't13')]) {
      reads = 0
      run()
      expect(reads).toBeLessThan(items.length * 30)
    }
  })
})
