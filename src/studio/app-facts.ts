/**
 * What a design says about each of its steps, in plain words: the facts the canvas draws on a step (what it does, and where a control acts:
 * it asks a model, waits for a person's approval, reads a folder or other source, changes things) and the controls on the whole app (the
 * spending cap, the model providers). Pure functions, no React, no DOM, no node:*. This only READS a design and the parts catalogue
 * summaries; the picture is the canvas's (src/components/whole-app), and nothing here lays anything out or edits anything.
 *
 * Share or keep (2026-12-19): in src/studio so the canvas view and the step popup (src/design) both read it (src/design may import
 * src/studio, not the other way round). It used to draw a map of its own too (`app-map.ts` and `AppMapView`); that picture is gone, so
 * there is one picture of an app, the canvas.
 */
/** A design is plain JSON; this reads it as such and takes no type from the design view. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type Draft = { [key: string]: Json }
/** What is needed of a part (the design view's `PartSummary` has these and more). */
export interface PartSummary { id: string; description: string; modelCalls: string; approval: string }

/** The step a person has chosen on the canvas. */
export interface Chosen { action: string; boxId: string }

/** What `whatCouldGoWrong` says about one step (the fields used here). */
export interface StepRiskLike { action: string; step: string; effect: string; where: string[]; unguarded: boolean; kind?: string }

type Obj = { [key: string]: Json }
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

export type FactBoxKind = 'start' | 'step' | 'decision' | 'end'
export type FactMarkKind = 'model' | 'approval' | 'source' | 'risk'
export interface FactMark { kind: FactMarkKind; text: string }

export interface FactBox {
  id: string
  kind: FactBoxKind
  /** Short and plain: what the step does. */
  title: string
  /** The longer description of the part, when the catalogue has one. */
  detail?: string
  marks: FactMark[]
}
export interface FactLane { action: string; description: string; boxes: FactBox[] }
export interface AppFacts {
  name: string
  lanes: FactLane[]
  /** Controls on the whole app. */
  controls: FactMark[]
}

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
function marksOf(node: Obj, part: PartSummary | undefined, ports: Obj, risk: StepRiskLike | undefined): FactMark[] {
  const marks: FactMark[] = []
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

/** The facts of one action's flow; null when it has no usable nodes. */
function laneOf(action: string, a: Obj, parts: Map<string, PartSummary>, ports: Obj, risks: StepRiskLike[]): FactLane | null {
  const flow = a.flow
  if (!isObj(flow) || !Array.isArray(flow.nodes)) return null
  const nodes = flow.nodes.filter((n): n is Obj => isObj(n) && typeof n.id === 'string' && typeof n.type === 'string')
  if (nodes.length === 0) return null
  const boxes: FactBox[] = nodes.map((n) => {
    const id = String(n.id)
    const partId = str(n.node_id)?.split('@')[0]
    const part = partId ? parts.get(partId) : undefined
    const kind: FactBoxKind = n.type === 'input' ? 'start' : n.type === 'output' ? 'end' : n.type === 'condition' ? 'decision' : 'step'
    const title = kind === 'start' ? 'Start' : kind === 'end' ? 'Finish' : kind === 'decision' ? `Is it so? ${words(id)}` : words(id)
    const detail = part?.description ? firstSentence(part.description) : undefined
    return {
      id, kind, title, ...(detail && kind === 'step' ? { detail } : {}),
      marks: kind === 'step' ? marksOf(n, part, ports, risks.find((r) => r.action === action && r.step === id)) : [],
    }
  })
  return { action, description: str(a.description) ?? '', boxes }
}

/** The facts of a design. Never throws: what it cannot read is left out. */
export function buildAppFacts(draft: Draft, partSummaries: PartSummary[] = [], risks: StepRiskLike[] = []): AppFacts {
  const parts = new Map(partSummaries.map((p) => [p.id, p]))
  const identity = isObj(draft.identity) ? draft.identity : {}
  const ports = isObj(draft.ports) ? draft.ports : {}
  const lanes: FactLane[] = []
  const actions = isObj(draft.actions) ? draft.actions : {}
  for (const [name, a] of Object.entries(actions)) {
    if (!isObj(a)) continue
    const lane = laneOf(name, a, parts, ports, risks)
    if (lane) lanes.push(lane)
  }

  const controls: FactMark[] = []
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
  return { name: str(identity.name) ?? 'Your app', lanes, controls }
}
