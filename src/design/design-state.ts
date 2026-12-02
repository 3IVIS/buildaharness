/**
 * Design surface state: a draft app design (spec/design-schema.ts), the actions that change it, live validation against
 * the part catalogue (spec/design-validate.ts) and the file format. Pure functions only: no React, no DOM, no node:*.
 *
 * Share or keep (2026-12-02): KEPT in the canvas app (src/design). It edits the design file the generator reads, but the
 * state shape (draft, selected action, which sections are open) belongs to this one screen, and the checks it shows are
 * already shared (`validateDesign` in the spec package). Move the pure parts (`addStep`, `serialiseDesign`,
 * `describeParts`) to a shared package only when a second surface (a CLI wizard, Aielia) needs them.
 *
 * The draft is deliberately loose (a plain JSON object): a half-made design is not yet a valid `AppDesign`, and the
 * validator, not the types, says what is missing. Nothing is repaired or dropped; unknown keys survive a load and save.
 */
import { validateDesign, formatPath } from '@buildaharness/flow-spec/design'
import type { CataloguePart, DesignIssue, PartCatalogue } from '@buildaharness/flow-spec/design'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Draft = { [key: string]: Json }

/** The frameworks exports can target, in the order the catalogue lists support. */
export const FRAMEWORKS = ['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] as const

export interface DesignState {
  draft: Draft
  /** The action open in the editor, or null. */
  selectedAction: string | null
  /** True when the draft differs from what was last loaded or saved. */
  dirty: boolean
}

export function emptyDraft(): Draft {
  return {
    design_version: '0.1',
    identity: { id: 'my-app', name: 'My app', version: '0.1.0', envPrefix: 'MYAPP' },
    settings: {},
    actions: {},
  }
}

export function initialState(draft: Draft = emptyDraft()): DesignState {
  return { draft, selectedAction: firstKey(draft.actions), dirty: false }
}

// ---------------------------------------------------------------------------
// Small helpers over loose JSON
// ---------------------------------------------------------------------------

const isObject = (v: unknown): v is { [key: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v)
const firstKey = (v: unknown): string | null => (isObject(v) ? (Object.keys(v)[0] ?? null) : null)
const clone = <T extends Json>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** The object at `key`, created when missing. */
function section(draft: Draft, key: string): { [key: string]: Json } {
  const existing = draft[key]
  if (isObject(existing)) return existing
  const fresh: { [key: string]: Json } = {}
  draft[key] = fresh
  return fresh
}

/** The flow's nodes, or null when the flow is missing or not an object of the shape the surface edits. */
function flowNodes(action: Json | undefined): Json[] | null {
  if (!isObject(action) || !isObject(action.flow)) return null
  return Array.isArray(action.flow.nodes) ? action.flow.nodes : null
}

const nodeType = (n: Json): string | undefined => (isObject(n) && typeof n.type === 'string' ? n.type : undefined)

/**
 * True when the action's flow is one straight path: edges are direct and join consecutive nodes. Only such a flow can be
 * edited here, because adding a part must not guess where a branch goes.
 */
export function isLinearFlow(action: Json | undefined): boolean {
  const nodes = flowNodes(action)
  if (!nodes || !isObject(action) || !isObject(action.flow)) return false
  if (nodes.some((n) => !['input', 'output', 'registered_node'].includes(nodeType(n) ?? ''))) return false
  const edges = action.flow.edges
  if (!Array.isArray(edges)) return false
  const ids = nodes.map((n) => (isObject(n) ? n.id : undefined))
  return (
    edges.length === nodes.length - 1 &&
    edges.every((e, i) => isObject(e) && e.type === 'direct' && e.from === ids[i] && e.to === ids[i + 1])
  )
}

function emptyFlow(id: string): Json {
  return {
    spec_version: '1.0.0',
    id,
    state_schema: { type: 'object', properties: {} },
    nodes: [
      { id: 'start', type: 'input', output_schema: { type: 'object', properties: {} } },
      { id: 'done', type: 'output' },
    ],
    edges: [{ type: 'direct', from: 'start', to: 'done' }],
  }
}

/** Rewrite the edges of a flow as one chain over its nodes, in order. */
function rechain(flow: { [key: string]: Json }): void {
  const nodes = (flow.nodes as Json[]).map((n) => (isObject(n) ? String(n.id) : ''))
  flow.edges = nodes.slice(0, -1).map((from, i) => ({ type: 'direct', from, to: nodes[i + 1] ?? '' }))
}

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const IDENT = /^[a-z][a-zA-Z0-9_]*$/

// ---------------------------------------------------------------------------
// The catalogue as the surface shows it
// ---------------------------------------------------------------------------

/** A part as the catalogue's full description has it; the fields the surface reads beyond what the validator needs. */
export interface DescribedPart extends CataloguePart {
  description?: string
}

export interface PartSummary {
  id: string
  description: string
  role: CataloguePart['role']
  modelCalls: string
  approval: CataloguePart['approval']
  support: { framework: string; level: string }[]
  /** The step operations a design can use now (a reviewed code template exists). Empty: shown, but cannot be added yet. */
  stepOperations: string[]
  /** True when the part is used as a decision rather than a step. */
  isDecision: boolean
}

export function describeParts(catalogue: PartCatalogue): PartSummary[] {
  return (catalogue.parts as readonly DescribedPart[]).map((p) => ({
    id: p.id,
    description: p.description ?? '',
    role: p.role,
    modelCalls: p.modelCalls,
    approval: p.approval,
    support: FRAMEWORKS.map((framework) => ({ framework, level: p.support?.[framework] ?? 'missing' })),
    stepOperations: (p.codegen ?? []).filter((c) => c.use === 'step').map((c) => c.operation),
    isDecision: (p.codegen ?? []).some((c) => c.use === 'decision'),
  }))
}

/** What a step of this part needs chosen: config key -> the design section its value comes from. */
export function stepConfigKeys(part: CataloguePart, operation: string): Record<string, 'folder_port' | 'judgement'> {
  return (part.codegen ?? []).find((c) => c.use === 'step' && c.operation === operation)?.config ?? {}
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type DesignAction =
  | { type: 'load'; draft: Draft }
  | { type: 'new' }
  | { type: 'set'; path: (string | number)[]; value: Json }
  | { type: 'remove'; path: (string | number)[] }
  | { type: 'addSetting'; name: string }
  | { type: 'addPort'; name: string }
  | { type: 'addJudgement'; name: string }
  | { type: 'addAction'; name: string }
  | { type: 'removeAction'; name: string }
  | { type: 'selectAction'; name: string | null }
  | { type: 'addStep'; action: string; part: CataloguePart; operation: string }
  | { type: 'removeStep'; action: string; nodeId: string }
  | { type: 'moveStep'; action: string; nodeId: string; by: -1 | 1 }
  | { type: 'setStepConfig'; action: string; nodeId: string; key: string; value: Json }

/** Set or remove the value at a path inside the draft. Intermediate objects are created; arrays are not grown. */
function setAt(draft: Draft, path: (string | number)[], value: Json | undefined): boolean {
  if (path.length === 0) return false
  let cursor: Json = draft
  for (const key of path.slice(0, -1)) {
    let next: Json | undefined
    if (Array.isArray(cursor) && typeof key === 'number') next = cursor[key]
    else if (isObject(cursor) && typeof key === 'string') {
      next = cursor[key]
      if (next === undefined) {
        next = {}
        cursor[key] = next
      }
    }
    if (next === undefined) return false
    cursor = next
  }
  const last = path[path.length - 1] as string | number
  if (Array.isArray(cursor) && typeof last === 'number') {
    if (value === undefined) cursor.splice(last, 1)
    else cursor[last] = value
    return true
  }
  if (isObject(cursor) && typeof last === 'string') {
    if (value === undefined) delete cursor[last]
    else cursor[last] = value
    return true
  }
  return false
}

const uniqueId = (taken: Set<string>, base: string): string => {
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}${n}`)) n++
  return `${base}${n}`
}

/**
 * The reducer. A refused change (a bad or duplicate name, a flow with branches) returns the same state object, so the
 * caller can tell by identity; `explainRefusal` says why.
 */
export function designReducer(state: DesignState, action: DesignAction): DesignState {
  switch (action.type) {
    case 'load':
      return initialState(action.draft)
    case 'new':
      return initialState()
    case 'selectAction':
      return { ...state, selectedAction: action.name }
    default:
      break
  }
  if (explainRefusal(state, action)) return state
  const draft = clone(state.draft)
  const touched = apply(draft, action, state)
  if (!touched) return state
  const selectedAction =
    action.type === 'addAction' ? action.name : action.type === 'removeAction' && state.selectedAction === action.name ? firstKey(draft.actions) : state.selectedAction
  return { draft, selectedAction, dirty: true }
}

function apply(draft: Draft, action: DesignAction, state: DesignState): boolean {
  switch (action.type) {
    case 'set':
      return setAt(draft, action.path, action.value)
    case 'remove':
      return setAt(draft, action.path, undefined)
    case 'addSetting':
      section(draft, 'settings')[action.name] = { type: 'string' }
      return true
    case 'addPort': {
      const settings = isObject(draft.settings) ? Object.keys(draft.settings) : []
      section(draft, 'ports')[action.name] = {
        kind: 'folder',
        root_setting: settings[0] ?? '',
        extensions: ['.txt', '.md'],
        maxFileBytes: 100000,
      }
      return true
    }
    case 'addJudgement':
      section(draft, 'judgements')[action.name] = {
        system: 'Say what to decide about each document.',
        source: { port: '' },
        records: '',
        list_key: 'results',
        id_field: 'path',
        entry: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      }
      return true
    case 'addAction':
      section(draft, 'actions')[action.name] = { stop: 'none', flow: emptyFlow(action.name) }
      return true
    case 'removeAction':
      delete section(draft, 'actions')[action.name]
      return true
    case 'addStep': {
      const nodes = flowNodes(section(draft, 'actions')[action.action])
      if (!nodes) return false
      const taken = new Set(nodes.map((n) => (isObject(n) ? String(n.id) : '')))
      const id = uniqueId(taken, (action.part.id.split('.').pop() ?? 'step').replace(/_(\w)/g, (_m, c: string) => c.toUpperCase()))
      const step: Json = {
        id,
        type: 'registered_node',
        node_id: action.part.id,
        node_version: action.part.version,
        config: { operation: action.operation },
      }
      nodes.splice(Math.max(nodes.length - 1, 1), 0, step)
      rechain((section(draft, 'actions')[action.action] as { flow: { [key: string]: Json } }).flow)
      return true
    }
    case 'removeStep':
    case 'moveStep':
    case 'setStepConfig': {
      const act = section(draft, 'actions')[action.action]
      const nodes = flowNodes(act)
      if (!nodes || !isObject(act)) return false
      const at = nodes.findIndex((n) => isObject(n) && n.id === action.nodeId && n.type === 'registered_node')
      if (at < 0) return false
      const node = nodes[at] as { [key: string]: Json }
      if (action.type === 'setStepConfig') {
        const config = isObject(node.config) ? node.config : (node.config = {})
        if (action.value === '') delete config[action.key]
        else config[action.key] = action.value
        return true
      }
      if (action.type === 'removeStep') nodes.splice(at, 1)
      else {
        const to = at + action.by
        if (to < 1 || to > nodes.length - 2) return false
        const other = nodes[to] as Json
        nodes[to] = node
        nodes[at] = other
      }
      rechain(act.flow as { [key: string]: Json })
      return true
    }
    default:
      void state
      return false
  }
}

/** Why an action would be refused, in words for a person, or null when it is fine. */
export function explainRefusal(state: DesignState, action: DesignAction): string | null {
  const names = (key: string): string[] => (isObject(state.draft[key]) ? Object.keys(state.draft[key] as object) : [])
  switch (action.type) {
    case 'addSetting':
      if (!IDENT.test(action.name)) return 'A setting name starts with a lower-case letter and uses letters, digits and _.'
      return names('settings').includes(action.name) ? `There is already a setting "${action.name}".` : null
    case 'addPort':
      if (!IDENT.test(action.name)) return 'A port name starts with a lower-case letter and uses letters, digits and _.'
      return names('ports').includes(action.name) ? `There is already a port "${action.name}".` : null
    case 'addJudgement':
      if (!IDENT.test(action.name)) return 'A judgement name starts with a lower-case letter and uses letters, digits and _.'
      return names('judgements').includes(action.name) ? `There is already a judgement "${action.name}".` : null
    case 'addAction':
      if (!KEBAB.test(action.name)) return 'An action name is lower-case words joined by hyphens, such as "review-notes".'
      return names('actions').includes(action.name) ? `There is already an action "${action.name}".` : null
    case 'addStep':
    case 'removeStep':
    case 'moveStep':
    case 'setStepConfig': {
      const act = isObject(state.draft.actions) ? state.draft.actions[action.action] : undefined
      if (act === undefined) return `There is no action "${action.action}".`
      return isLinearFlow(act) ? null : `The flow of "${action.action}" has branches or other nodes; edit it in the design file.`
    }
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Live validation and the file format
// ---------------------------------------------------------------------------

export interface ValidationView {
  ok: boolean
  issues: DesignIssue[]
}

/** Validate the draft against the catalogue. Never throws: a throw from the validator becomes one issue. */
export function validateDraft(draft: Draft, catalogue: PartCatalogue, exportTo?: readonly string[]): ValidationView {
  try {
    const result = validateDesign(draft, catalogue, exportTo ? { exportTo } : {})
    return result.ok ? { ok: true, issues: [] } : { ok: false, issues: result.issues }
  } catch (error) {
    return { ok: false, issues: [{ path: '(design)', message: error instanceof Error ? error.message : String(error) }] }
  }
}

/** The issues whose path is at or below `prefix` (`actions.review`). */
export function issuesUnder(issues: readonly DesignIssue[], prefix: string): DesignIssue[] {
  return issues.filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`) || i.path.startsWith(`${prefix}[`))
}

/** The file text: two-space JSON and a final newline, like the design files in the repository. */
export function serialiseDesign(draft: Draft): string {
  return `${JSON.stringify(draft, null, 2)}\n`
}

/** `<id>.app.json`, the design file's name. */
export function designFileName(draft: Draft): string {
  const id = isObject(draft.identity) && typeof draft.identity.id === 'string' && KEBAB.test(draft.identity.id) ? draft.identity.id : 'design'
  return `${id}.app.json`
}

export type ParseResult = { ok: true; draft: Draft } | { ok: false; message: string }

/** Read a design file's text. Anything that is a JSON object loads (the validator reports what is wrong with it). */
export function parseDesignFile(text: string): ParseResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    return { ok: false, message: `Not JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!isObject(value)) return { ok: false, message: 'A design file is a JSON object.' }
  return { ok: true, draft: value }
}

export { formatPath }
