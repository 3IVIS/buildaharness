/**
 * The app map: a design drawn as boxes and connections. Pure functions, no React, no DOM, no node:*.
 *
 * Share or keep (2026-12-18): in src/studio so the Build screen and the design view both draw it (src/design may import src/studio, not the
 * other way round). It only reads a design
 * and the parts catalogue summaries; nothing here edits a design. Each action becomes a lane: the start, its steps, its
 * yes/no decisions and its end, laid out left to right by how far a box is from the start. A box says in words what it does and
 * carries marks where a control acts: it asks a model, it waits for a person's approval, it reads a folder or other source.
 */
/** A design is plain JSON; the map reads it as such and takes no type from the design view. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type Draft = { [key: string]: Json }
/** What the map needs to know of a part (the design view's `PartSummary` has these and more). */
export interface PartSummary { id: string; description: string; modelCalls: string; approval: string }

/** The box a person has chosen on the map. */
export interface Chosen { action: string; boxId: string }

/** What `whatCouldGoWrong` says about one step (the fields the map uses). */
export interface StepRiskLike { action: string; step: string; effect: string; where: string[]; unguarded: boolean; kind?: string }

type Obj = { [key: string]: Json }
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

export type MapBoxKind = 'start' | 'step' | 'decision' | 'end'
export type MapMarkKind = 'model' | 'approval' | 'source' | 'risk'
export interface MapMark { kind: MapMarkKind; text: string }

export interface MapBox {
  id: string
  kind: MapBoxKind
  /** Short and plain: what the box does. */
  title: string
  /** The longer description of the part, when the catalogue has one. */
  detail?: string
  marks: MapMark[]
  /** Column and row in the lane (0-based); x and y are the pixel position of the box's top left corner. */
  col: number
  row: number
  x: number
  y: number
}
export interface MapLink { from: string; to: string; label?: 'yes' | 'no' }
export interface MapLane {
  action: string
  description: string
  boxes: MapBox[]
  links: MapLink[]
  width: number
  height: number
}
export interface AppMap {
  name: string
  lanes: MapLane[]
  /** App-wide controls, shown above the lanes. */
  controls: MapMark[]
  /** What the map could not show, in words. */
  notes: string[]
}

export const BOX_W = 200
export const BOX_H = 180
export const GAP_X = 56
export const GAP_Y = 24
export const LANE_PAD = 16

function firstSentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  const end = t.search(/[.!?](\s|$)/)
  const s = end === -1 ? t : t.slice(0, end + 1)
  return s.length > 90 ? `${s.slice(0, 87).trimEnd()}…` : s
}

function words(id: string): string {
  const t = id.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase()
  return t ? t[0]!.toUpperCase() + t.slice(1) : id
}

/** The marks a step carries, from its part and its settings. */
function marksOf(node: Obj, part: PartSummary | undefined, ports: Obj, risk: StepRiskLike | undefined): MapMark[] {
  const marks: MapMark[] = []
  if (risk && (risk.effect === 'reversible' || risk.effect === 'irreversible')) {
    const where = risk.where.length ? ` (${risk.where.join(', ')})` : ''
    const how = risk.effect === 'irreversible' ? 'cannot be put back' : 'can be put back'
    marks.push({ kind: 'risk', text: `Changes things${where}; ${how}${risk.unguarded ? '; nothing asks first' : ''}` })
  }
  const config = isObj(node.config) ? node.config : {}
  if (str(config.judgement) || (part && part.modelCalls !== '0' && part.modelCalls !== '')) {
    const j = str(config.judgement)
    marks.push({ kind: 'model', text: j ? `Asks a model: ${words(j)}` : 'Asks a model' })
  }
  if (part && part.approval !== 'none') marks.push({ kind: 'approval', text: part.approval === 'caller' ? 'Waits for the caller to approve' : 'Waits for your approval' })
  const port = str(config.port)
  if (port) {
    const kind = isObj(ports[port]) ? str((ports[port] as Obj).kind) : undefined
    marks.push({ kind: 'source', text: kind ? `Reads ${kind}: ${words(port)}` : `Reads ${words(port)}` })
  }
  return marks
}

/** Lay one action's flow out; null when it has no usable nodes. */
function laneOf(action: string, a: Obj, parts: Map<string, PartSummary>, ports: Obj, notes: string[], risks: StepRiskLike[]): MapLane | null {
  const flow = a.flow
  if (!isObj(flow) || !Array.isArray(flow.nodes)) return null
  const nodes = flow.nodes.filter((n): n is Obj => isObj(n) && typeof n.id === 'string' && typeof n.type === 'string')
  if (nodes.length === 0) return null
  const byId = new Map(nodes.map((n) => [String(n.id), n]))

  const links: MapLink[] = []
  for (const e of Array.isArray(flow.edges) ? flow.edges : []) {
    if (isObj(e) && typeof e.from === 'string' && typeof e.to === 'string' && byId.has(e.from) && byId.has(e.to)) links.push({ from: e.from, to: e.to })
  }
  for (const n of nodes) {
    if (n.type !== 'condition') continue
    const branches = Array.isArray(n.branches) ? n.branches.filter(isObj) : []
    for (const b of branches) if (typeof b.target === 'string' && byId.has(b.target)) links.push({ from: String(n.id), to: b.target, label: 'yes' })
    if (typeof n.default_target === 'string' && byId.has(n.default_target)) links.push({ from: String(n.id), to: n.default_target, label: 'no' })
  }

  // Column = the longest way from a start box. A loop would never settle, so the walk is bounded and a loop is said in the notes.
  const col = new Map<string, number>()
  const starts = nodes.filter((n) => n.type === 'input').map((n) => String(n.id))
  for (const s of starts.length ? starts : [String(nodes[0]!.id)]) col.set(s, 0)
  for (let pass = 0; pass < nodes.length + 1; pass++) {
    let changed = false
    for (const l of links) {
      const c = col.get(l.from)
      if (c === undefined) continue
      if ((col.get(l.to) ?? -1) < c + 1) {
        if (c + 1 > nodes.length) { notes.push(`The "${action}" action loops back on itself; the map shows it once, from its start.`); return finishLane(action, a, nodes, links.filter((x) => (col.get(x.to) ?? 0) > (col.get(x.from) ?? 0)), col, parts, ports, risks) }
        col.set(l.to, c + 1)
        changed = true
      }
    }
    if (!changed) break
  }
  for (const n of nodes) if (!col.has(String(n.id))) { col.set(String(n.id), 0); notes.push(`In the "${action}" action, "${String(n.id)}" is not reached from the start.`) }
  return finishLane(action, a, nodes, links, col, parts, ports, risks)
}

function finishLane(action: string, a: Obj, nodes: Obj[], links: MapLink[], col: Map<string, number>, parts: Map<string, PartSummary>, ports: Obj, risks: StepRiskLike[]): MapLane {
  const rowsInCol = new Map<number, number>()
  const boxes: MapBox[] = nodes.map((n) => {
    const id = String(n.id)
    const c = col.get(id) ?? 0
    const r = rowsInCol.get(c) ?? 0
    rowsInCol.set(c, r + 1)
    const partId = str(n.node_id)?.split('@')[0]
    const part = partId ? parts.get(partId) : undefined
    const kind: MapBoxKind = n.type === 'input' ? 'start' : n.type === 'output' ? 'end' : n.type === 'condition' ? 'decision' : 'step'
    const title = kind === 'start' ? 'Start' : kind === 'end' ? 'Finish' : kind === 'decision' ? `Is it so? ${words(id)}` : words(id)
    const detail = part?.description ? firstSentence(part.description) : undefined
    return {
      id, kind, title, ...(detail && kind === 'step' ? { detail } : {}),
      marks: kind === 'step' ? marksOf(n, part, ports, risks.find((r) => r.action === action && r.step === id)) : [],
      col: c, row: r,
      x: LANE_PAD + c * (BOX_W + GAP_X), y: LANE_PAD + r * (BOX_H + GAP_Y),
    }
  })
  const cols = Math.max(...boxes.map((b) => b.col)) + 1
  const rows = Math.max(...boxes.map((b) => b.row)) + 1
  return {
    action,
    description: str(a.description) ?? '',
    boxes, links,
    width: LANE_PAD * 2 + cols * BOX_W + (cols - 1) * GAP_X,
    height: LANE_PAD * 2 + rows * BOX_H + (rows - 1) * GAP_Y,
  }
}

/** Draw a design as lanes of boxes. Never throws: what it cannot place goes in `notes`. */
export function buildAppMap(draft: Draft, partSummaries: PartSummary[] = [], risks: StepRiskLike[] = []): AppMap {
  const parts = new Map(partSummaries.map((p) => [p.id, p]))
  const identity = isObj(draft.identity) ? draft.identity : {}
  const notes: string[] = []
  const ports = isObj(draft.ports) ? draft.ports : {}
  const lanes: MapLane[] = []
  const actions = isObj(draft.actions) ? draft.actions : {}
  for (const [name, a] of Object.entries(actions)) {
    if (!isObj(a)) continue
    const lane = laneOf(name, a, parts, ports, notes, risks)
    if (lane) lanes.push(lane)
  }

  const controls: MapMark[] = []
  const model = isObj(draft.model) ? draft.model : {}
  const settings = isObj(draft.settings) ? draft.settings : {}
  const capKey = str(model.cap_setting)
  if (capKey) {
    const cap = isObj(settings[capKey]) ? (settings[capKey] as Obj).default : undefined
    controls.push({ kind: 'model', text: typeof cap === 'number' ? `Spending cap: no model call starts once $${cap} is spent` : 'Spending cap: set by you when the app runs' })
  }
  const backends = Array.isArray(model.backends) ? model.backends.filter((b): b is string => typeof b === 'string') : []
  if (backends.length) controls.push({ kind: 'model', text: `Model providers: ${backends.join(', ')}` })
  if (!capKey && lanes.some((l) => l.boxes.some((b) => b.marks.some((m) => m.kind === 'model')))) {
    controls.push({ kind: 'approval', text: 'This app asks a model but has no spending cap in its design' })
  }
  return { name: str(identity.name) ?? 'Your app', lanes, controls, notes }
}
