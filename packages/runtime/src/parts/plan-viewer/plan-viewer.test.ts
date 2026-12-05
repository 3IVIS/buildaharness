import { describe, expect, it } from 'vitest'
import { followSelection, highlightCells, navModelFrom, planNavigator, planToSnapshot, scrollIndicators, createPlanViewer, type GraphLayoutEngine, type PlanSource } from './index'
import { NAMED_PLANS, edgesOf, toyLayout } from './testkit/generators'

describe('plan viewer part (the pieces that need no graph engine)', () => {
  it('walks a plan with the keyboard model', () => {
    const { nodes } = NAMED_PLANS.diamond
    const { boxes } = toyLayout(nodes)
    const m = navModelFrom(nodes, boxes)
    const s0 = planNavigator.start(m, m.ids[0])
    const s1 = planNavigator.press(m, s0, 'down')
    expect(m.dependents[m.ids[0]]).toContain(s1.cur)
    expect(planNavigator.press(m, s1, 'up').cur).toBe(m.ids[0])
  })

  it('keeps the selected box in view and reports the hidden edges', () => {
    const grid = { width: 100, height: 40 }
    const v = followSelection({ left: 0, top: 0, width: 20, height: 10 }, { id: 'x', x: 60, y: 30, w: 10, h: 3 }, grid, { cols: 20, rows: 10 })
    expect(v.left + v.width).toBeGreaterThanOrEqual(70)
    expect(scrollIndicators(v, grid)).toEqual({ up: true, down: v.top + v.height < 40, left: true, right: v.left + v.width < 100 })
  })

  it('highlights the cells of the edges that touch a node', () => {
    const cells = highlightCells({ edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }], routes: { 'a>b': [[1, 2]], 'b>c': [[3, 4]] } } as never, 'a')
    expect([...cells]).toEqual(['1,2'])
  })

  it('turns a plan record into a snapshot and the nodes the terminal draws', () => {
    const plan: PlanSource = { successCriteria: 'Ship', rationale: 'why', tasks: [
      { id: 'a', description: 'A', depends_on: [], status: 'COMPLETE' },
      { id: 'b', description: 'B', depends_on: ['a'], status: 'PENDING' },
      { id: 'c', description: 'C', depends_on: ['b'], status: 'COMPLETE', cancelled: true },
    ] }
    const r = planToSnapshot(plan)
    expect(r.nodes.find((n) => n.id === 'b')?.status).toBe('ready')
    expect(r.nodes.find((n) => n.id === 'c')?.status).toBe('cancelled')
    expect(r.snapshot.nodes.plan.node_type).toBe('goal')
    expect(r.snapshot.nodes.c.result).toBe('(cancelled by you)')
    expect(edgesOf(r.nodes).length).toBeGreaterThan(0)
  })

  it('binds a graph engine and never throws on an engine that fails', () => {
    const broken: GraphLayoutEngine = { graphlib: { Graph: class { setGraph(): void { throw new Error('no engine') } } }, layout: () => undefined }
    const r = createPlanViewer(broken).renderPlan([{ id: 'a', label: 'A', status: 'pending', deps: [] }])
    expect(r).toMatchObject({ ok: false, reason: 'cannot_draw', message: 'no engine' })
  })
})
