import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import partsFile from '@buildaharness/nodes/parts.json'
import { buildAppFacts, type PartSummary } from '../../studio/app-facts'
import { whatCouldGoWrong } from '../../studio/risks'
import { designToGraph, laneId, splitStepId, stepId } from './design-graph'

const design = JSON.parse(readFileSync(join(__dirname, '../../../packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')) as { actions: Record<string, { flow: { nodes: { id: string }[]; edges: unknown[] } }> }
const parts: PartSummary[] = (partsFile as unknown as { parts: { id: string; description?: string; modelCalls?: string; approval?: string }[] }).parts.map((p) => ({ id: p.id, description: p.description ?? '', modelCalls: p.modelCalls ?? '0', approval: p.approval ?? 'none' }))
const map = buildAppFacts(design as never, parts, whatCouldGoWrong(design, partsFile as never))

describe('designToGraph: the whole app as one canvas graph', () => {
  const g = designToGraph(design, map)
  const names = Object.keys(design.actions)

  it('has one lane per action and every step of every action, under its lane', () => {
    for (const action of names) {
      const lane = g.nodes.find((n) => n.id === laneId(action))
      expect(lane?.type).toBe('lane')
      const steps = g.nodes.filter((n) => n.parentId === laneId(action))
      expect(steps.map((s) => s.id).sort()).toEqual(design.actions[action]!.flow.nodes.map((n) => stepId(action, n.id)).sort())
    }
  })
  it('keeps the flow editor\'s own node types, so a step is drawn as it is in the flow editor', () => {
    const real = design.actions[names[0]!]!.flow.nodes as unknown as { id: string; type: string }[]
    for (const n of real) expect(g.nodes.find((x) => x.id === stepId(names[0]!, n.id))?.type).toBe(n.type)
  })
  it('puts a parent before its children, which the canvas needs', () => {
    for (const n of g.nodes) if (n.parentId) expect(g.nodes.findIndex((x) => x.id === n.parentId)).toBeLessThan(g.nodes.indexOf(n))
  })
  it('joins steps with arrows inside their own action only', () => {
    expect(g.edges.length).toBeGreaterThan(0)
    for (const e of g.edges) expect(e.source.split('::')[0]).toBe(e.target.split('::')[0])
    const ids = new Set(g.nodes.map((n) => n.id))
    for (const e of g.edges) { expect(ids.has(e.source)).toBe(true); expect(ids.has(e.target)).toBe(true) }
  })
  it('lays the lanes out one under another without overlap, and every step inside its lane', () => {
    const lanes = g.nodes.filter((n) => n.type === 'lane')
    for (let i = 1; i < lanes.length; i++) {
      const prev = lanes[i - 1]!
      expect(lanes[i]!.position.y).toBeGreaterThanOrEqual(prev.position.y + Number((prev.style as { height: number }).height))
    }
    for (const lane of lanes) {
      const w = Number((lane.style as { width: number }).width)
      const h = Number((lane.style as { height: number }).height)
      for (const s of g.nodes.filter((n) => n.parentId === lane.id)) {
        expect(s.position.x).toBeGreaterThanOrEqual(0)
        expect(s.position.y).toBeGreaterThanOrEqual(0)
        expect(s.position.x + 200).toBeLessThanOrEqual(w)
        expect(s.position.y + 60).toBeLessThanOrEqual(h)
      }
    }
  })
  it('shows what acts where: the app-wide controls on top, and marks on the steps that ask a model or change things', () => {
    expect(g.nodes.filter((n) => n.type === 'control').length).toBe(map.controls.length)
    expect(map.controls.length).toBeGreaterThan(0)
    const marked = g.nodes.filter((n) => Array.isArray((n.data as { marks?: unknown[] }).marks))
    expect(marked.length).toBeGreaterThan(0)
    expect(JSON.stringify(marked.map((n) => n.data.marks))).toMatch(/Asks a model/)
  })
  it('says which cases fail on a lane', () => {
    const f = designToGraph(design, map, { [names[0]!]: ['03-x.json'] })
    expect((f.nodes.find((n) => n.id === laneId(names[0]!))!.data as { failing: string[] }).failing).toEqual(['03-x.json'])
  })
  it('does not break on a design with no actions, or an action with no flow', () => {
    expect(designToGraph({}, map).nodes.filter((n) => n.type === 'lane')).toHaveLength(0)
    const bare = designToGraph({ actions: { a: { description: 'x' } } }, { ...map, lanes: [], controls: [] })
    expect(bare.nodes.map((n) => n.id)).toEqual(['app::title', laneId('a')])
  })
  it('says what this is: one app with a name and its actions, so the lanes read as parts of one app', () => {
    const title = g.nodes.find((n) => n.id === 'app::title')
    expect(title?.type).toBe('app')
    expect((title!.data as { name: string }).name).toBe('Document triage')
    expect((title!.data as { actions: string[] }).actions).toEqual(names)
    expect(designToGraph({}, map).nodes.find((n) => n.id === 'app::title')?.data).toMatchObject({ name: 'Untitled app', actions: [] })
    expect(splitStepId('app::title')).toBeUndefined()
  })
  it('puts the limits in a column under the title on a narrow screen, and the lanes below them', () => {
    const wide = designToGraph(design, map)
    const narrow = designToGraph(design, map, {}, new Set(), { stackControls: true })
    const cw = narrow.nodes.filter((n) => n.type === 'control')
    expect(cw.every((c) => c.position.x === 0)).toBe(true)
    expect(new Set(cw.map((c) => c.position.y)).size).toBe(cw.length)
    const firstLane = (g: typeof wide) => g.nodes.find((n) => n.type === 'lane')!.position.y
    expect(firstLane(narrow)).toBeGreaterThan(firstLane(wide))
  })
  it('marks the box of a step that has a problem, first, as needing attention', () => {
    const a = names[0]!
    const stepNode = design.actions[a]!.flow.nodes.find((n) => (n as { type?: string }).type === 'registered_node')!.id
    const g = designToGraph(design, map, {}, new Set(), { problems: new Map([[stepId(a, stepNode), ['It needs a setting: judgement']]]) })
    const marks = (g.nodes.find((n) => n.id === stepId(a, stepNode))!.data as { marks: { kind: string; text: string }[] }).marks
    expect(marks[0]).toEqual({ kind: 'problem', text: 'Needs attention: It needs a setting: judgement' })
    expect(marks.length).toBeGreaterThan(1)
  })
  it('reads a canvas id back into an action and a step', () => {
    expect(splitStepId(stepId('review', 'list'))).toEqual({ action: 'review', node: 'list' })
    expect(splitStepId(laneId('review'))).toBeUndefined()
    expect(splitStepId('control::0')).toBeUndefined()
  })
})
