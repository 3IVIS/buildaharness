// The whole app as one canvas graph. Each action of a design is a lane (a container node); its steps are the action's own flow, converted
// by the same function the flow editor uses (store/spec-graph), so a step looks exactly as it does in the flow editor. What the design
// adds on top is drawn as small marks on the steps ("asks a model", "waits for your approval", "changes things") and as control nodes
// along the top (the spending cap, the model providers). Pure: no store, no browser.
import type { Edge as XYEdge } from '@xyflow/react'
import type { FlowSpec } from '../../spec/schema'
import { computeLayout, NODE_W, specToGraph } from '../../store/spec-graph'
import type { CanvasNode } from '../../store'
import type { AppFacts, FactMark } from '../../studio/app-facts'
import { mainLine } from './edit-ops'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The room a step is given in its lane: taller than a bare box, because a step can carry marks. */
export const STEP_H = 150
/** A step with one mark, and with none, are shorter. */
export const STEP_H_ONE = 116
export const STEP_H_PLAIN = 84
/** A step's width on the canvas (the canvas's own box). */
export const NODE_W_STEP = NODE_W
export const LANE_HEAD = 44
export const LANE_PAD = 16
export const LANE_GAP = 24
export const CONTROL_W = 300
export const CONTROL_H = 64
/** The title of the app, top left, and beside it the limits on the whole app. */
export const HEADER_W = 340
export const HEADER_H = 160
const CONTROLS_GAP = 32
/** A limits chip stacked under the title is about two lines of text. */
const CHIP_H = 52

/** `<action>::<node id>`: a step's id on the whole-app canvas, so two actions can both have a step called "list". */
export const stepId = (action: string, node: string): string => `${action}::${node}`
export const laneId = (action: string): string => `lane::${action}`
/** The action and the step inside it, from a canvas id; undefined for lanes and controls. */
export function splitStepId(id: string): { action: string; node: string } | undefined {
  const i = id.indexOf('::')
  if (i < 0 || id.startsWith('lane::') || id.startsWith('control::') || id.startsWith('app::')) return undefined
  return { action: id.slice(0, i), node: id.slice(i + 2) }
}

export interface AppGraph { nodes: CanvasNode[]; edges: XYEdge[] }

/** `failing`: case names that fail, by action (from the last run of the cases). */
/**
 * `editable`: the actions whose flow the design can edit as a line of steps. In those, a step on the main line can be dragged and joined,
 * and the start can be joined from; elsewhere the boxes are fixed.
 */
export interface GraphOptions {
  /** For each step (`action::node`), what is wrong with it: shown on its box as needing attention. */
  problems?: ReadonlyMap<string, string[]>
  /** On a narrow screen the limits go in a column under the title, not in a row beside it. */
  stackControls?: boolean
}

export function designToGraph(draft: unknown, map: AppFacts, failing: Record<string, string[]> = {}, editable: ReadonlySet<string> = new Set(), options: GraphOptions = {}): AppGraph {
  const nodes: CanvasNode[] = []
  const edges: XYEdge[] = []
  const actions = isObj(draft) && isObj(draft.actions) ? draft.actions : {}

  // what this is: one app, with its name, and how many things it can do. The lanes below are those things.
  const names = Object.entries(actions).filter(([, a]) => isObj(a)).map(([n]) => n)
  const appName = isObj(draft) && isObj(draft.identity) && typeof draft.identity.name === 'string' && draft.identity.name ? draft.identity.name : 'Untitled app'
  nodes.push({ id: 'app::title', type: 'app', position: { x: 0, y: 0 }, data: { name: appName, actions: names }, draggable: false, selectable: false })
  // the controls that act on the whole app, in a row beside the title
  const stacked = options.stackControls === true
  map.controls.forEach((c: FactMark, i) => {
    const at = stacked ? { x: 0, y: HEADER_H + 4 + i * (CHIP_H + 4) } : { x: HEADER_W + 24 + i * (CONTROL_W + 16), y: (HEADER_H - CONTROL_H) / 2 }
    nodes.push({ id: `control::${i}`, type: 'control', position: at, data: { kind: c.kind, text: c.text, first: i === 0 }, draggable: false, selectable: false })
  })
  let y = (stacked ? HEADER_H + 4 + map.controls.length * (CHIP_H + 4) : HEADER_H) + (stacked ? 12 : CONTROLS_GAP)

  const marksOf = new Map<string, FactMark[]>()
  const titleOf = new Map<string, string>()
  for (const lane of map.lanes) for (const box of lane.boxes) { marksOf.set(stepId(lane.action, box.id), box.marks); titleOf.set(stepId(lane.action, box.id), box.title) }

  for (const [action, a] of Object.entries(actions)) {
    if (!isObj(a)) continue
    const flow = isObj(a.flow) && Array.isArray(a.flow.nodes) && Array.isArray(a.flow.edges) ? (a.flow as unknown as FlowSpec) : undefined
    const made = flow ? specToGraph(flow) : { nodes: [] as CanvasNode[], edges: [] as XYEdge[] }
    // a lane is laid out with boxes as tall as its busiest step needs, so it does not take room it does not need
    const most = Math.max(0, ...made.nodes.map((n) => (marksOf.get(stepId(action, n.id)) ?? []).length + (options.problems?.get(stepId(action, n.id)) ?? []).length))
    const stepH = most >= 2 ? STEP_H : most === 1 ? STEP_H_ONE : STEP_H_PLAIN
    const placed = computeLayout(made.nodes, made.edges, { nodesep: 24, ranksep: 56, margin: 0, height: stepH })

    let maxX = 0
    let maxY = 0
    const lane = laneId(action)
    const line = editable.has(action) ? new Set(mainLine(flow) ?? []) : new Set<string>()
    const steps = placed.map((n) => {
      maxX = Math.max(maxX, n.position.x + NODE_W)
      maxY = Math.max(maxY, n.position.y + stepH)
      const trouble = (options.problems?.get(stepId(action, n.id)) ?? []).map((text): FactMark => ({ kind: 'problem' as FactMark['kind'], text: `Needs attention: ${text}` }))
      const marks = [...trouble, ...(marksOf.get(stepId(action, n.id)) ?? [])]
      // a part's step has no name of its own in the design file: the old map's plain-words title ("List", "Judge") is its label
      const label = typeof n.data.label === 'string' && n.data.label ? n.data.label : titleOf.get(stepId(action, n.id))
      return {
        ...n,
        id: stepId(action, n.id),
        parentId: lane,
        // a step's place inside its lane: under the lane's title, with a margin
        position: { x: n.position.x + LANE_PAD, y: n.position.y + LANE_HEAD },
        data: { ...n.data, ...(label ? { label } : {}), ...(marks.length > 0 ? { marks } : {}), action, nodeId: n.id },
        // a step on the main line of an editable action can be moved and joined; the start can be joined from; the finish stays
        draggable: line.has(n.id),
        connectable: line.has(n.id) || (editable.has(action) && n.type === 'input'),
      } as CanvasNode
    })
    const width = Math.max(maxX + LANE_PAD * 2, 480)
    const height = Math.max(maxY + LANE_HEAD + LANE_PAD, 150)
    nodes.push({
      id: lane, type: 'lane', position: { x: 0, y }, selectable: false, draggable: false, zIndex: 0,
      style: { width, height },
      data: { action, description: typeof a.description === 'string' ? a.description : '', failing: failing[action] ?? [] },
    })
    nodes.push(...steps)
    for (const e of made.edges) edges.push({ ...e, id: `${action}::${e.id}`, source: stepId(action, e.source), target: stepId(action, e.target), selectable: false })
    y += height + LANE_GAP
  }
  return { nodes, edges }
}
