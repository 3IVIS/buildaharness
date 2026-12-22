import { describe, expect, it } from 'vitest'
import { checkDependency, dependencyPredecessors, dependencyProblem, dependencySuccessors, leafDependencies, readyItems, type GraphLink } from './link-graph'
import { addTreeItem, moveTreeItem, type TreeItem } from './work-tree'

/** A neutral example: the steps of a dinner. */
interface Step extends TreeItem {
  cooked?: boolean
}

const SCOPE = { kind: 'before', type: 'step' }
const link = (id: string, from: string, to: string, kind = 'before'): GraphLink => ({ id, kind, from: { type: 'step', id: from }, to: { type: 'step', id: to }, origin: 'drawn' })
const step = (id: string, parentId: string | undefined, order: number, cooked?: boolean): Step => ({ id, order, ...(parentId ? { parentId } : {}), ...(cooked ? { cooked } : {}) })

// sauce(chop, simmer), pasta(boil, drain), serve
const dinner: Step[] = [step('sauce', undefined, 0), step('chop', 'sauce', 0), step('simmer', 'sauce', 1), step('pasta', undefined, 1), step('boil', 'pasta', 0), step('drain', 'pasta', 1), step('serve', undefined, 2)]
const links = [link('l1', 'chop', 'simmer'), link('l2', 'boil', 'drain'), link('l3', 'sauce', 'serve'), link('l4', 'pasta', 'serve')]

describe('dependencies between the items of a tree', () => {
  it('puts a link on a parent on all of its leaves, and ignores other kinds', () => {
    expect(leafDependencies(dinner, [link('l3', 'sauce', 'pasta'), link('x', 'serve', 'chop', 'goes_with')], SCOPE).map((d) => `${d.from}>${d.to}:${d.linkId}`)).toEqual(['chop>boil:l3', 'chop>drain:l3', 'simmer>boil:l3', 'simmer>drain:l3'])
  })

  it('refuses itself, an unknown item and an item above or below', () => {
    expect(checkDependency(dinner, links, SCOPE, 'chop', 'chop')).toEqual({ ok: false, reason: 'self' })
    expect(checkDependency(dinner, links, SCOPE, 'chop', 'nothing')).toEqual({ ok: false, reason: 'no_such_item' })
    expect(checkDependency(dinner, links, SCOPE, 'sauce', 'chop')).toEqual({ ok: false, reason: 'ancestor' })
    expect(checkDependency(dinner, links, SCOPE, 'chop', 'sauce')).toEqual({ ok: false, reason: 'ancestor' })
    expect(checkDependency(dinner, links, SCOPE, 'simmer', 'boil')).toEqual({ ok: true })
  })

  it('names the circle, also one that goes through a parent', () => {
    expect(checkDependency(dinner, links, SCOPE, 'serve', 'chop')).toEqual({ ok: false, reason: 'circle', circle: ['serve', 'chop', 'serve'], linkIds: ['l3'] })
    expect(checkDependency(dinner, links, SCOPE, 'simmer', 'chop')).toEqual({ ok: false, reason: 'circle', circle: ['simmer', 'chop', 'simmer'], linkIds: ['l1'] })
    expect(checkDependency(dinner, [...links, link('l5', 'drain', 'chop')], SCOPE, 'simmer', 'pasta')).toEqual({ ok: false, reason: 'circle', circle: ['simmer', 'drain', 'chop', 'simmer'], linkIds: ['l5', 'l1'] })
  })

  it('finds what a move would break', () => {
    expect(dependencyProblem(dinner, links, SCOPE)).toBeUndefined()
    const under = moveTreeItem(dinner, 'serve', { parentId: 'sauce' })
    expect(under.ok && dependencyProblem(under.items, links, SCOPE)).toEqual({ reason: 'ancestor', linkId: 'l3' })
    // boil has to be done before drain; with drain's place taken into the sauce and the sauce before boil, that is a circle
    const all = [...links, link('l5', 'sauce', 'boil')]
    expect(dependencyProblem(dinner, all, SCOPE)).toBeUndefined()
    const moved = moveTreeItem(dinner, 'drain', { parentId: 'sauce' })
    expect(moved.ok && dependencyProblem(moved.items, all, SCOPE)).toMatchObject({ reason: 'circle', linkIds: expect.arrayContaining(['l2', 'l5']) })
  })

  it('gives what comes directly before and after, for a leaf and a parent', () => {
    expect(dependencyPredecessors(dinner, links, SCOPE, 'serve')).toEqual(['chop', 'simmer', 'boil', 'drain'])
    expect(dependencySuccessors(dinner, links, SCOPE, 'sauce')).toEqual(['serve'])
    expect(dependencySuccessors(dinner, links, SCOPE, 'chop')).toEqual(['simmer', 'serve'])
    expect(dependencyPredecessors(dinner, links, SCOPE, 'chop')).toEqual([])
  })

  it('gives what can be started now', () => {
    const finished = (s: Step): boolean => !!s.cooked
    expect(readyItems(dinner, links, SCOPE, { finished })).toEqual(['chop', 'boil'])
    const later = dinner.map((s) => (s.id === 'chop' ? { ...s, cooked: true } : s))
    expect(readyItems(later, links, SCOPE, { finished })).toEqual(['simmer', 'boil'])
    expect(readyItems(later, links, SCOPE, { finished, eligible: (s) => s.id !== 'boil' })).toEqual(['simmer'])
  })

  it('never accepts a circle over random links and moves', () => {
    let seed = 7
    const random = (n: number): number => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    // A second, plain check of the expanded graph: repeatedly take away what nothing points to.
    const hasCircle = (items: Step[], ls: GraphLink[]): boolean => {
      let edges = leafDependencies(items, ls, SCOPE)
      for (;;) {
        const targets = new Set(edges.map((e) => e.to))
        const left = edges.filter((e) => targets.has(e.from))
        if (left.length === edges.length) return edges.length > 0
        edges = left
      }
    }
    expect(hasCircle(dinner, [link('a', 'chop', 'boil'), link('b', 'boil', 'chop')])).toBe(true)

    const refused = { circle: 0, move: 0 }
    for (let run = 0; run < 60; run++) {
      let items: Step[] = []
      let ls: GraphLink[] = []
      for (let i = 0; i < 12; i++) {
        const added = addTreeItem(items, step(`s${i}`, undefined, 0), i && random(2) ? { parentId: `s${random(i)}` } : {})
        if (added.ok) items = added.items
      }
      for (let turn = 0; turn < 60; turn++) {
        if (random(3)) {
          const [from, to] = [`s${random(12)}`, `s${random(12)}`]
          const check = checkDependency(items, ls, SCOPE, from, to)
          const next = [...ls, link(`l${turn}`, from, to)]
          if (check.ok) ls = next
          else if (check.reason === 'circle') {
            refused.circle++
            expect(hasCircle(items, next)).toBe(true)
            expect(check.circle[0]).toBe(check.circle[check.circle.length - 1])
          }
        } else {
          const moved = moveTreeItem(items, `s${random(12)}`, random(4) ? { parentId: `s${random(12)}` } : {})
          if (!moved.ok) continue
          const problem = dependencyProblem(moved.items, ls, SCOPE)
          if (!problem) items = moved.items
          else refused.move++
          if (problem?.reason === 'circle') expect(hasCircle(moved.items, ls)).toBe(true)
        }
        expect(hasCircle(items, ls)).toBe(false)
        expect(dependencyProblem(items, ls, SCOPE)).toBeUndefined()
      }
    }
    expect(refused.circle).toBeGreaterThan(0)
    expect(refused.move).toBeGreaterThan(0)
  })
})
