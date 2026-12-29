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
import { conditionExpr, contains, defaultCondition, listAt, locate, parseFlowTree, writeFlowTree } from './flow-tree'
import type { ConditionValue, FlowTree, Place, TreeItem } from './flow-tree'

import { applySectionAction, explainSectionRefusal } from './design-sections'
import { stateRef, wireNewStep } from './wiring'
import type { SectionAction } from './design-sections'
export * from './design-sections'
export { parseCondition, parseFlowTree } from './flow-tree'
export type { FlowTree, Place, Side, TreeItem } from './flow-tree'
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Draft = { [key: string]: Json }

/** The model backends a design can list, in the schema's order. */
export const BACKENDS = ['anthropic', 'openai', 'openrouter', 'deepseek', 'proxy', 'claude-cli'] as const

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

/** A valid minimal design: one action whose flow goes straight from its input to its output. */
export function starterDraft(): Draft {
  const draft = emptyDraft()
  draft.actions = { hello: { description: 'Say hello.', stop: 'none', flow: emptyFlow('hello') } }
  return draft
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

/** Run an edit over the action's flow as a tree and write the tree back; false (nothing changed) when it is not a tree or the edit declines. */
function withTree(draft: Draft, actionName: string, edit: (tree: FlowTree, flow: { [key: string]: Json }) => boolean): boolean {
  const act = section(draft, 'actions')[actionName]
  if (!isObject(act) || !isObject(act.flow)) return false
  const tree = parseFlowTree(act.flow)
  if (!tree || !edit(tree, act.flow)) return false
  writeFlowTree(act.flow, tree)
  return true
}

/** Every node of a flow tree in the order the flow runs: the input, then the items of the main line (a condition, then its two sides). */
const nodesInOrder = (tree: FlowTree): { [key: string]: Json }[] => {
  const out: { [key: string]: Json }[] = [tree.input]
  const add = (items: TreeItem[]) => items.forEach((i) => { out.push(i.node); if (i.kind === 'condition') { add(i.yes); add(i.no) } })
  add(tree.main)
  return out
}

const flowIds = (tree: FlowTree): string[] => {
  const ids = [String(tree.input.id), String(tree.output.id)]
  const add = (items: TreeItem[]) => items.forEach((i) => { ids.push(String(i.node.id)); if (i.kind === 'condition') { add(i.yes); add(i.no) } })
  add(tree.main)
  return ids
}

const stateProps = (flow: { [key: string]: Json }): { [key: string]: Json } =>
  isObject(flow.state_schema) && isObject(flow.state_schema.properties) ? flow.state_schema.properties : {}

/** The first input field that is also a state key: what a new condition tests until the author picks another. */
function firstInputKey(flow: { [key: string]: Json }): string | undefined {
  const input = Array.isArray(flow.nodes) ? flow.nodes.find((n) => isObject(n) && n.type === 'input') : undefined
  const props = isObject(input) && isObject(input.output_schema) && isObject(input.output_schema.properties) ? input.output_schema.properties : {}
  return Object.keys(props).find((k) => k in stateProps(flow))
}

/** The state keys a condition can test (the flow's state schema), with their types. */
export function stateKeys(action: Json | undefined): { key: string; type: string }[] {
  if (!isObject(action) || !isObject(action.flow)) return []
  return Object.entries(stateProps(action.flow)).map(([key, v]) => ({ key, type: isObject(v) ? String(v.type ?? '') : '' }))
}

export type ValueKind = 'string' | 'number' | 'boolean'

export const valueKind = (v: Json | undefined): ValueKind => (typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : 'string')

/** Carry a scalar over to another kind, keeping what can be kept ("5" to 5, 1 to true); what cannot becomes the kind's empty value. */
export function convertValue(v: Json | undefined, kind: ValueKind): string | number | boolean {
  if (kind === 'boolean') return v === true || v === 'true' || v === 1
  if (kind === 'number') {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : typeof v === 'boolean' ? Number(v) : 0
    return Number.isFinite(n) ? n : 0
  }
  return v === undefined || v === null ? '' : String(v)
}

function whereOf(draft: Draft, decision: string): { [key: string]: Json } | undefined {
  const dec = isObject(draft.decisions) ? draft.decisions[decision] : undefined
  const plan = isObject(dec) ? dec.plan : undefined
  const where = isObject(plan) ? plan.where : undefined
  return isObject(where) ? where : undefined
}

/**
 * The kind the validator expects for `plan.where.equals`: the type of the compared field in the judgement that keeps the
 * decision's records (integer counts as number). Undefined when no judgement or field says.
 */
export function expectedEqualsKind(draft: Draft, decision: string): ValueKind | undefined {
  const dec = isObject(draft.decisions) ? draft.decisions[decision] : undefined
  const plan = isObject(dec) && isObject(dec.plan) ? dec.plan : undefined
  const where = plan && isObject(plan.where) ? plan.where : undefined
  if (!plan || !where || !isObject(draft.judgements)) return undefined
  for (const j of Object.values(draft.judgements)) {
    if (!isObject(j) || j.records !== plan.records || !isObject(j.entry) || !isObject(j.entry.properties)) continue
    const prop = j.entry.properties[String(where.field)]
    const type = isObject(prop) ? prop.type : undefined
    if (type === 'boolean') return 'boolean'
    if (type === 'number' || type === 'integer') return 'number'
    if (type === 'string') return 'string'
  }
  return undefined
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
export type StepConfigKind = 'folder_port' | 'judgement' | 'setting' | 'text' | 'list_field' | 'group_field'

export function stepConfigKeys(part: CataloguePart, operation: string): Record<string, StepConfigKind> {
  return (part.codegen ?? []).find((c) => c.use === 'step' && c.operation === operation)?.config ?? {}
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type DesignAction =
  | { type: 'load'; draft: Draft; /** True when the draft is a change not yet saved (a change asked for in words, or put back). */ dirty?: boolean }
  | { type: 'new' }
  | { type: 'set'; path: (string | number)[]; value: Json }
  | { type: 'remove'; path: (string | number)[] }
  | { type: 'addSetting'; name: string }
  | { type: 'addPort'; name: string }
  | { type: 'addJudgement'; name: string }
  | { type: 'addAction'; name: string }
  | { type: 'addModel' }
  | { type: 'addRecords'; name: string }
  | { type: 'addExtractor'; name: string }
  | { type: 'addAppStep'; name: string }
  | { type: 'addRecordOp'; name: string }
  | { type: 'addAppModule'; name: string }
  | { type: 'addDecision'; name: string; operation: 'move' | 'undo' }
  /** Add a scalar property to a schema's `properties` object (a judgement entry, an app step's input or output). */
  | { type: 'addProperty'; path: (string | number)[]; name: string }
  /** Append an item to the array at `path`. */
  | { type: 'append'; path: (string | number)[]; value: Json }
  | { type: 'toggleExport'; framework: string }
  | { type: 'removeAction'; name: string }
  | { type: 'selectAction'; name: string | null }
  | { type: 'addStep'; action: string; part: CataloguePart; operation: string; into?: Place }
  | { type: 'removeStep'; action: string; nodeId: string }
  | { type: 'moveStep'; action: string; nodeId: string; by: -1 | 1 }
  | { type: 'setStepConfig'; action: string; nodeId: string; key: string; value: Json }
  /** Say where one input of a step comes from: a key of the flow's state (undefined: connected to nothing). */
  | { type: 'wireInput'; action: string; nodeId: string; key: string; stateKey: string | undefined }
  /** Add a condition (if/else) at the end of the main line or of one side of another condition. `key` is the state key it tests. */
  | { type: 'addCondition'; action: string; into?: Place; key?: string }
  /** Change what a condition tests. The expression is built, never typed, so it always matches what the validator reads. */
  | { type: 'setCondition'; action: string; nodeId: string; key: string; op: '==' | '!='; value: ConditionValue }
  /** Move a step or condition (with what is inside it) to the end of the main line or of one side of a condition. */
  | { type: 'moveStepInto'; action: string; nodeId: string; into?: Place }
  /** Give an action an input field (it is also a key of the flow's state, so a condition can test it). */
  | { type: 'addActionInput'; action: string; name: string; valueType: 'string' | 'boolean' | 'number' | 'integer' }
  /** Turn one of the model's backends on or off; the backend setting's choices follow. */
  | { type: 'toggleBackend'; backend: string }
  /** Turn one extractor port on or off for a folder port. */
  | { type: 'toggleExtractor'; port: string; extractor: string }
  /** Change the type of the value a move plan compares with (`plan.where.equals`), converting what is there. */
  | { type: 'setEqualsKind'; decision: string; kind: ValueKind }
  /** Add a feature (a switch unless `kind` says otherwise). Ids are unique. */
  | { type: 'addFeature'; id: string; kind?: FeatureKind }
  /** Remove a feature; refused while another feature, a tool or an action still names it. */
  | { type: 'removeFeature'; id: string }
  /** Change the kind of a feature; the fields that belong to the old kind are replaced by those of the new one. */
  | { type: 'setFeatureKind'; id: string; kind: FeatureKind }
  /** Change one field of a feature; an undefined value (or an empty text) removes an optional field. */
  | { type: 'setFeature'; id: string; field: FeatureField; value: Json | undefined }
  /** Add or remove one feature from another feature's `requires`. */
  | { type: 'toggleFeatureRequires'; id: string; requires: string }
  | { type: 'addTool'; name: string }
  | { type: 'removeTool'; name: string }
  /** Change one field of a tool; `stage` takes the name of a decision (or undefined to remove it). */
  | { type: 'setTool'; name: string; field: ToolField; value: Json | undefined }
  | { type: 'addCustomAction'; name: string }
  | { type: 'removeCustomAction'; name: string }
  | { type: 'setCustomAction'; name: string; field: 'description' | 'stop'; value: Json | undefined }
  /** Add or remove one feature from the `needs_features` of an action or a custom action. */
  | { type: 'toggleNeedsFeature'; section: 'actions' | 'custom_actions'; name: string; feature: string }
  /** Add a mailbox port (and a boolean read setting that starts off, when the design has none). */
  | { type: 'addMailbox'; name: string }
  | { type: 'setMailbox'; port: string; field: MailboxField; value: Json | undefined }
  | { type: 'addMailboxExclude'; port: string; list: MailboxList; value: string }
  | { type: 'removeMailboxExclude'; port: string; list: MailboxList; value: string }
  | SectionAction


export type FeatureKind = 'switch' | 'mode' | 'budget'
export const FEATURE_KINDS: readonly FeatureKind[] = ['switch', 'mode', 'budget']
export type FeatureField = 'description' | 'default' | 'choices' | 'min' | 'max' | 'integer' | 'who' | 'caution' | 'locked' | 'env'
export type ToolField = 'description' | 'effect' | 'harness_class' | 'output' | 'enabled_by' | 'stage'
export type MailboxField = 'route' | 'read_setting' | 'folder' | 'window_days' | 'maxThreads'
export type MailboxList = 'exclude_folders' | 'exclude_senders'
export const TOOL_EFFECTS = ['read', 'local', 'review', 'reversible', 'outward'] as const
export const HARNESS_CLASSES = ['read', 'write', 'execute', 'network'] as const
export const MAILBOX_ROUTES = ['imap', 'apple_mail', 'gmail', 'graph'] as const

const FEATURE_ID = /^[a-z][a-zA-Z0-9_]*$|^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/

/** The features of the draft (objects only), in order. */
function featureList(draft: Draft): { [key: string]: Json }[] {
  return Array.isArray(draft.features) ? draft.features.filter(isObject) : []
}
export const featureIds = (draft: Draft): string[] => featureList(draft).map((f) => String(f.id))
const featureOf = (draft: Draft, id: string) => featureList(draft).find((f) => f.id === id)

/** Who names a feature: other features (requires), tools (enabled_by), actions and custom actions (needs_features). Empty: free to remove. */
export function featureUsers(draft: Draft, id: string): string[] {
  const users: string[] = []
  for (const f of featureList(draft)) if (Array.isArray(f.requires) && f.requires.includes(id)) users.push(`feature "${String(f.id)}"`)
  if (isObject(draft.tools)) for (const [n, t] of Object.entries(draft.tools)) if (isObject(t) && t.enabled_by === id) users.push(`tool "${n}"`)
  for (const key of ['actions', 'custom_actions'] as const) {
    const sec = draft[key]
    if (isObject(sec)) for (const [n, a] of Object.entries(sec)) if (isObject(a) && Array.isArray(a.needs_features) && a.needs_features.includes(id)) users.push(`${key === 'actions' ? 'action' : 'custom action'} "${n}"`)
  }
  return users
}

/** The fields a feature of this kind has, besides the common ones. */
function defaultsFor(kind: FeatureKind): { [key: string]: Json } {
  if (kind === 'mode') return { choices: ['off', 'on'], default: 'off' }
  if (kind === 'budget') return { min: 0, max: 10, default: 0 }
  return { default: false }
}

function newFeature(id: string, kind: FeatureKind): { [key: string]: Json } {
  return { id, description: 'Say what this switches.', kind, ...defaultsFor(kind), who: 'user' }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Why this feature field change is refused, or null. */
function featureFieldRefusal(draft: Draft, feature: { [key: string]: Json }, field: FeatureField, value: Json | undefined): string | null {
  const kind = feature.kind
  const empty = value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
  switch (field) {
    case 'description':
      return typeof value === 'string' && value.trim() !== '' ? null : 'A feature needs a description.'
    case 'who':
      return value === 'user' || value === 'operator' ? null : 'Who is "user" or "operator".'
    case 'default':
      if (kind === 'switch') return typeof value === 'boolean' ? null : 'The default of a switch is on or off.'
      if (kind === 'mode') return typeof value === 'string' && Array.isArray(feature.choices) && feature.choices.includes(value) ? null : 'The default of a mode is one of its choices.'
      if (!isNum(value)) return 'The default of a budget is a number.'
      if (isNum(feature.min) && value < feature.min) return `The default is below the minimum (${feature.min}).`
      if (isNum(feature.max) && value > feature.max) return `The default is above the maximum (${feature.max}).`
      if (feature.integer === true && !Number.isInteger(value)) return 'The budget is a whole number.'
      return null
    case 'choices':
      if (kind !== 'mode') return 'Only a mode has choices.'
      if (!Array.isArray(value) || value.length < 2 || !value.every((x) => typeof x === 'string' && x !== '')) return 'A mode needs at least two choices.'
      return new Set(value).size === value.length ? null : 'The choices must differ from each other.'
    case 'min':
    case 'max': {
      if (kind !== 'budget') return 'Only a budget has limits.'
      if (empty) return null
      if (!isNum(value)) return `The ${field}imum is a number.`
      if (field === 'min' && isNum(feature.max) && value > feature.max) return 'The minimum is above the maximum.'
      if (field === 'max' && isNum(feature.min) && value < feature.min) return 'The maximum is below the minimum.'
      return null
    }
    case 'integer':
      return kind === 'budget' ? (typeof value === 'boolean' || empty ? null : 'Whole number is on or off.') : 'Only a budget can be a whole number.'
    case 'caution':
      return empty || typeof value === 'string' ? null : 'A caution is text.'
    case 'locked':
      return empty || typeof value === 'boolean' ? null : 'Locked is on or off.'
    case 'env':
      return empty || (typeof value === 'string' && ENV_NAME.test(value)) ? null : 'An environment variable is upper case letters, digits and _.'
    default:
      void draft
      return `"${String(field)}" is not a field of a feature.`
  }
}

const toolOf = (draft: Draft, name: string) => (isObject(draft.tools) && isObject(draft.tools[name]) ? (draft.tools[name] as { [key: string]: Json }) : undefined)
const customOf = (draft: Draft, name: string) => (isObject(draft.custom_actions) && isObject(draft.custom_actions[name]) ? (draft.custom_actions[name] as { [key: string]: Json }) : undefined)
const portOf = (draft: Draft, name: string) => (isObject(draft.ports) && isObject(draft.ports[name]) ? (draft.ports[name] as { [key: string]: Json }) : undefined)

/** The boolean settings a mailbox can use as its read setting (one that does not start on). */
export function booleanSettings(draft: Draft): string[] {
  return isObject(draft.settings) ? Object.entries(draft.settings).filter(([, s]) => isObject(s) && s.type === 'boolean').map(([k]) => k) : []
}

/** Set `value` at `key`, or remove the key when the value is empty. */
function putOrDrop(target: { [key: string]: Json }, key: string, value: Json | undefined): void {
  if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete target[key]
  else target[key] = value
}

/** Delete a section that has been emptied: an empty `features`, `tools` or `custom_actions` would still make exports refuse the design. */
function dropIfEmpty(draft: Draft, key: string): void {
  const v = draft[key]
  if (v === undefined) return
  if (Array.isArray(v) ? v.length === 0 : isObject(v) && Object.keys(v).length === 0) delete draft[key]
}

/** The choices for a step config key of a given kind, taken from the design; undefined for free text. */
export function stepConfigOptions(draft: Draft, keys: Record<string, StepConfigKind>, config: { [key: string]: Json }, key: string): string[] | undefined {
  const kind = keys[key]
  const names = (sec: string, only?: (x: { [k: string]: Json }) => boolean): string[] => {
    const v = draft[sec]
    return isObject(v) ? Object.entries(v).filter(([, x]) => !only || (isObject(x) && only(x))).map(([k]) => k) : []
  }
  if (kind === 'folder_port') return names('ports', (x) => x.kind === 'folder')
  if (kind === 'judgement') return names('judgements')
  if (kind === 'setting') return names('settings', (x) => x.type === 'string' && x.secret !== true)
  if (kind !== 'list_field' && kind !== 'group_field') return undefined
  const judgementKey = Object.keys(keys).find((k) => keys[k] === 'judgement')
  const j = judgementKey && isObject(draft.judgements) ? draft.judgements[String(config[judgementKey] ?? '')] : undefined
  const props = isObject(j) && isObject(j.entry) && isObject(j.entry.properties) ? j.entry.properties : {}
  const type = (v: Json | undefined) => (isObject(v) ? v.type : undefined)
  if (kind === 'list_field') return Object.entries(props).filter(([, v]) => type(v) === 'array').map(([k]) => k)
  const listKey = Object.keys(keys).find((k) => keys[k] === 'list_field')
  const list = listKey ? config[listKey] : undefined
  let fields: { [key: string]: Json } = props
  if (typeof list === 'string' && list !== '') {
    const item = props[list]
    const items = isObject(item) ? item.items : undefined
    fields = isObject(items) && isObject(items.properties) ? items.properties : {}
  }
  return Object.entries(fields).filter(([, v]) => type(v) !== 'array').map(([k]) => k)
}

/** True when the step's config key may be left out (the part's `optional` list). */
export function stepConfigOptional(part: CataloguePart, operation: string, key: string): boolean {
  return ((part.codegen ?? []).find((c) => c.use === 'step' && c.operation === operation)?.optional ?? []).includes(key)
}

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
      return action.dirty ? { ...initialState(action.draft), dirty: true } : initialState(action.draft)
    case 'new':
      return { ...initialState(starterDraft()), dirty: true }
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
    case 'addModel': {
      const settings = section(draft, 'settings')
      const take = (name: string, def: Json) => { if (!(name in settings)) settings[name] = def }
      take('backend', { type: 'enum', choices: ['anthropic'], default: 'anthropic' })
      take('apiKey', { type: 'string', secret: true })
      take('capUsd', { type: 'positive', default: 5 })
      draft.model = { backends: ['anthropic'], backend_setting: 'backend', key_setting: 'apiKey', cap_setting: 'capUsd', export_model: 'gpt-6-luna' }
      return true
    }
    case 'addRecords':
      section(draft, 'records')[action.name] = { persist: true }
      return true
    case 'addExtractor':
      section(draft, 'ports')[action.name] = { kind: 'extractor', extension: '.docx', format: 'word' }
      return true
    case 'addAppStep':
      section(draft, 'app_steps')[action.name] = {
        description: 'Say what this step does.',
        input: { type: 'object', properties: {} },
        output: { type: 'object', properties: {} },
      }
      return true
    case 'addRecordOp':
      section(draft, 'record_ops')[action.name] = {
        description: 'Say what this operation does.',
        fn: { part: 'parts.article_ops', export: 'declaredOp' },
        config: { kind: 'set_field', path: ['field'], arg: 0 },
        args: [{ name: 'value', type: 'string' }],
      }
      return true
    case 'addAppModule':
      section(draft, 'app_modules')[action.name] = { path: `src/app/${action.name}.ts`, exports: ['run'] }
      return true
    case 'addDecision': {
      const ports = isObject(draft.ports) ? Object.entries(draft.ports).filter(([, p]) => isObject(p) && p.kind === 'folder').map(([k]) => k) : []
      const moves = isObject(draft.decisions) ? Object.entries(draft.decisions).filter(([, d]) => isObject(d) && d.operation === 'move').map(([k]) => k) : []
      const records = isObject(draft.records) ? Object.keys(draft.records) : []
      section(draft, 'decisions')[action.name] =
        action.operation === 'undo'
          ? { part: 'parts.file_move@1', operation: 'undo', needs: 'approval', of: moves[0] ?? '' }
          : {
              part: 'parts.file_move@1', operation: 'move', needs: 'approval', port: ports[0] ?? '', fingerprint: 'text', maxMoves: 100,
              plan: { from_state: 'documents', records: records[0] ?? '', where: { field: 'needsAction', equals: true }, to: 'needs-action/{id}' },
            }
      return true
    }
    case 'addProperty': {
      let cursor: Json | undefined = draft
      for (const key of action.path) cursor = Array.isArray(cursor) && typeof key === 'number' ? cursor[key] : isObject(cursor) && typeof key === 'string' ? cursor[key] : undefined
      if (!isObject(cursor)) return false
      cursor[action.name] = { type: 'string' }
      return true
    }
    case 'append': {
      let cursor: Json | undefined = draft
      for (const key of action.path) cursor = Array.isArray(cursor) && typeof key === 'number' ? cursor[key] : isObject(cursor) && typeof key === 'string' ? cursor[key] : undefined
      if (!Array.isArray(cursor)) return false
      cursor.push(clone(action.value))
      return true
    }
    case 'toggleExport': {
      const current = Array.isArray(draft.exports) ? draft.exports.filter((x): x is string => typeof x === 'string') : []
      const next = current.includes(action.framework) ? current.filter((x) => x !== action.framework) : FRAMEWORKS.filter((f) => f === action.framework || current.includes(f))
      draft.exports = next
      return true
    }
    case 'removeAction':
      delete section(draft, 'actions')[action.name]
      return true
    case 'addStep': {
      return withTree(draft, action.action, (tree, flow) => {
        const list = listAt(tree, action.into)
        if (!list) return false
        const taken = new Set(flowIds(tree))
        const id = uniqueId(taken, (action.part.id.split('.').pop() ?? 'step'))
        const before = nodesInOrder(tree)
        const node: { [key: string]: Json } = { id, type: 'registered_node', node_id: action.part.id, node_version: action.part.version, config: { operation: action.operation } }
        list.push({ kind: 'step', node })
        // a step that has just been added is wired the way the reference designs are: its outputs to state, its inputs to the best earlier output
        wireNewStep(flow, node, action.part, action.operation, before)
        return true
      })
    }
    case 'wireInput': {
      return withTree(draft, action.action, (tree) => {
        const at = locate(tree, action.nodeId)
        const item = at?.list[at.index]
        if (!item || item.kind !== 'step') return false
        const map = isObject(item.node.input_map) ? item.node.input_map : (item.node.input_map = {})
        if (action.stateKey === undefined) delete map[action.key]
        else map[action.key] = stateRef(action.stateKey)
        if (Object.keys(map).length === 0) delete item.node.input_map
        return true
      })
    }
    case 'addCondition':
      return withTree(draft, action.action, (tree, flow) => {
        const list = listAt(tree, action.into)
        const key = action.key ?? firstInputKey(flow)
        if (!list || !key) return false
        const prop = stateProps(flow)[key]
        const cond = defaultCondition(key, isObject(prop) ? prop.type : undefined)
        const id = uniqueId(new Set(flowIds(tree)), 'check')
        list.push({
          kind: 'condition',
          node: { id, type: 'condition', branches: [{ condition: { type: 'expr', expr: conditionExpr(cond) ?? '' }, target: '' }], default_target: '' },
          yes: [],
          no: [],
        })
        return true
      })
    case 'setCondition':
      return withTree(draft, action.action, (tree) => {
        const at = locate(tree, action.nodeId)
        const item = at?.list[at.index]
        const expr = conditionExpr(action)
        if (!item || item.kind !== 'condition' || expr === null) return false
        const branches = item.node.branches as { [k: string]: Json }[]
        branches[0] = { ...branches[0]!, condition: { type: 'expr', expr } }
        return true
      })
    case 'moveStepInto':
      return withTree(draft, action.action, (tree) => {
        const at = locate(tree, action.nodeId)
        const target = listAt(tree, action.into)
        if (!at || !target) return false
        const [item] = at.list.splice(at.index, 1)
        if (!item) return false
        target.push(item)
        return true
      })
    case 'addActionInput':
      return withTree(draft, action.action, (tree, flow) => {
        const props = (isObject(tree.input.output_schema) ? tree.input.output_schema : (tree.input.output_schema = { type: 'object', properties: {} })) as { [k: string]: Json }
        const inputProps = isObject(props.properties) ? props.properties : (props.properties = {})
        const schema = isObject(flow.state_schema) ? flow.state_schema : (flow.state_schema = { type: 'object', properties: {} })
        const state = isObject(schema.properties) ? schema.properties : (schema.properties = {})
        inputProps[action.name] = { type: action.valueType }
        state[action.name] = { type: action.valueType }
        return true
      })
    case 'toggleBackend': {
      const model = draft.model
      if (!isObject(model)) return false
      const current = Array.isArray(model.backends) ? model.backends.filter((x): x is string => typeof x === 'string') : []
      const next = BACKENDS.filter((b) => (b === action.backend ? !current.includes(b) : current.includes(b)))
      model.backends = next
      const setting = typeof model.backend_setting === 'string' && isObject(draft.settings) ? draft.settings[model.backend_setting] : undefined
      if (isObject(setting) && setting.type === 'enum') {
        setting.choices = [...next]
        if (typeof setting.default === 'string' && !next.includes(setting.default as never)) setting.default = next[0] ?? ''
      }
      return true
    }
    case 'toggleExtractor': {
      const port = isObject(draft.ports) ? draft.ports[action.port] : undefined
      if (!isObject(port)) return false
      const current = Array.isArray(port.extractors) ? port.extractors.filter((x): x is string => typeof x === 'string') : []
      const next = current.includes(action.extractor) ? current.filter((x) => x !== action.extractor) : [...current, action.extractor]
      if (next.length === 0) delete port.extractors
      else port.extractors = next
      return true
    }
    case 'setEqualsKind': {
      const where = whereOf(draft, action.decision)
      if (!where) return false
      where.equals = convertValue(where.equals, action.kind)
      return true
    }
    case 'addFeature': {
      const list = Array.isArray(draft.features) ? draft.features : (draft.features = [])
      list.push(newFeature(action.id, action.kind ?? 'switch'))
      return true
    }
    case 'removeFeature':
      draft.features = featureList(draft).filter((f) => f.id !== action.id)
      dropIfEmpty(draft, 'features')
      return true
    case 'setFeatureKind': {
      const f = featureOf(draft, action.id)
      if (!f) return false
      for (const k of ['choices', 'min', 'max', 'integer', 'default']) delete f[k]
      Object.assign(f, defaultsFor(action.kind))
      f.kind = action.kind
      return true
    }
    case 'setFeature': {
      const f = featureOf(draft, action.id)
      if (!f) return false
      // a switch default of false and locked of false are the defaults: keep the file short
      if (action.field === 'choices' && Array.isArray(action.value)) {
        f.choices = action.value
        if (!action.value.includes(f.default as string)) f.default = action.value[0] as string
        return true
      }
      if ((action.field === 'locked' || action.field === 'integer') && action.value === false) delete f[action.field]
      else if (action.field === 'description' || action.field === 'who' || action.field === 'default') f[action.field] = action.value as Json
      else putOrDrop(f, action.field, action.value)
      return true
    }
    case 'toggleFeatureRequires': {
      const f = featureOf(draft, action.id)
      if (!f) return false
      const current = Array.isArray(f.requires) ? f.requires.map(String) : []
      putOrDrop(f, 'requires', current.includes(action.requires) ? current.filter((x) => x !== action.requires) : [...current, action.requires])
      return true
    }
    case 'addTool':
      section(draft, 'tools')[action.name] = { effect: 'read', harness_class: 'read' }
      return true
    case 'removeTool':
      delete section(draft, 'tools')[action.name]
      dropIfEmpty(draft, 'tools')
      return true
    case 'setTool': {
      const t = toolOf(draft, action.name)
      if (!t) return false
      if (action.field === 'stage') {
        if (typeof action.value === 'string' && action.value !== '') t.stage = { decision: action.value }
        else delete t.stage
      } else if (action.field === 'effect' || action.field === 'harness_class') t[action.field] = action.value as Json
      else putOrDrop(t, action.field, action.value)
      return true
    }
    case 'addCustomAction':
      section(draft, 'custom_actions')[action.name] = {
        description: 'Say what this action does.',
        input: { type: 'object', properties: {} },
        output: { type: 'object', properties: {} },
      }
      return true
    case 'removeCustomAction':
      delete section(draft, 'custom_actions')[action.name]
      dropIfEmpty(draft, 'custom_actions')
      return true
    case 'setCustomAction': {
      const a = customOf(draft, action.name)
      if (!a) return false
      if (action.field === 'description') a.description = action.value as Json
      else putOrDrop(a, 'stop', action.value)
      return true
    }
    case 'toggleNeedsFeature': {
      const a = (section(draft, action.section) as { [k: string]: Json })[action.name]
      if (!isObject(a)) return false
      const current = Array.isArray(a.needs_features) ? a.needs_features.map(String) : []
      putOrDrop(a, 'needs_features', current.includes(action.feature) ? current.filter((x) => x !== action.feature) : [...current, action.feature])
      return true
    }
    case 'addMailbox': {
      const settings = section(draft, 'settings')
      let read = booleanSettings(draft).find((k) => !(isObject(settings[k]) && settings[k].default === true))
      if (!read) {
        read = uniqueId(new Set(Object.keys(settings)), `${action.name}Read`)
        settings[read] = { type: 'boolean', default: false, help: 'Lets a model read this mailbox.' }
      }
      section(draft, 'ports')[action.name] = { kind: 'mailbox', route: 'imap', read_setting: read }
      return true
    }
    case 'setMailbox': {
      const p = portOf(draft, action.port)
      if (!p) return false
      if (action.field === 'route' || action.field === 'read_setting') p[action.field] = action.value as Json
      else putOrDrop(p, action.field, action.value)
      return true
    }
    case 'addMailboxExclude':
    case 'removeMailboxExclude': {
      const p = portOf(draft, action.port)
      if (!p) return false
      const current = Array.isArray(p[action.list]) ? (p[action.list] as Json[]).map(String) : []
      putOrDrop(p, action.list, action.type === 'addMailboxExclude' ? [...current, action.value.trim()] : current.filter((x) => x !== action.value))
      return true
    }
    case 'removeStep':
    case 'moveStep':
    case 'setStepConfig':
      return withTree(draft, action.action, (tree) => {
        const at = locate(tree, action.nodeId)
        const item = at?.list[at.index]
        if (!at || !item) return false
        if (action.type === 'setStepConfig') {
          if (item.kind !== 'step' || item.node.type !== 'registered_node') return false
          const config = isObject(item.node.config) ? item.node.config : (item.node.config = {})
          if (action.value === '') delete config[action.key]
          else config[action.key] = action.value
          return true
        }
        if (action.type === 'removeStep') {
          at.list.splice(at.index, 1)
          return true
        }
        const to = at.index + action.by
        if (to < 0 || to >= at.list.length) return false
        const other = at.list[to] as TreeItem
        at.list[to] = item
        at.list[at.index] = other
        return true
      })
    default:
      void state
      return applySectionAction(draft, action)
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
    case 'addRecords':
      if (!IDENT.test(action.name)) return 'A records name starts with a lower-case letter and uses letters, digits and _.'
      return names('records').includes(action.name) ? `There are already records "${action.name}".` : null
    case 'addExtractor':
      if (!IDENT.test(action.name)) return 'An extractor name starts with a lower-case letter and uses letters, digits and _.'
      return names('ports').includes(action.name) ? `There is already a port "${action.name}".` : null
    case 'addAppStep':
      if (!IDENT.test(action.name)) return 'A step name starts with a lower-case letter and uses letters, digits and _.'
      return names('app_steps').includes(action.name) ? `There is already a step "${action.name}".` : null
    case 'addRecordOp':
      if (!IDENT.test(action.name)) return 'An operation name starts with a lower-case letter and uses letters, digits and _.'
      return names('record_ops').includes(action.name) || names('actions').includes(action.name) || names('custom_actions').includes(action.name) ? `There is already an operation or action "${action.name}".` : null
    case 'addAppModule':
      if (!IDENT.test(action.name)) return 'A module name starts with a lower-case letter and uses letters, digits and _.'
      return names('app_modules').includes(action.name) ? `There is already a module "${action.name}".` : null
    case 'addDecision':
      if (!IDENT.test(action.name)) return 'A decision name starts with a lower-case letter and uses letters, digits and _.'
      return names('decisions').includes(action.name) ? `There is already a decision "${action.name}".` : null
    case 'addModel':
      return isObject(state.draft.model) ? 'The design already has a model.' : null
    case 'addProperty':
      return IDENT.test(action.name) ? null : 'A property name starts with a lower-case letter and uses letters, digits and _.'
    case 'addStep':
    case 'removeStep':
    case 'moveStep':
    case 'setStepConfig':
    case 'wireInput':
    case 'addCondition':
    case 'setCondition':
    case 'moveStepInto':
    case 'addActionInput': {
      const act = isObject(state.draft.actions) ? state.draft.actions[action.action] : undefined
      if (act === undefined) return `There is no action "${action.action}".`
      const flow = isObject(act) ? act.flow : undefined
      const tree = parseFlowTree(flow)
      if (!tree || !isObject(flow)) return `The flow of "${action.action}" has branches that do not join again, a loop or nodes the tree cannot show; edit it in the design file.`
      const place = 'into' in action ? action.into : undefined
      if ('into' in action && !listAt(tree, place)) return `There is no condition "${place?.condition ?? ''}" in "${action.action}".`
      if (action.type === 'addActionInput') {
        if (!IDENT.test(action.name)) return 'An input name starts with a lower-case letter and uses letters, digits and _.'
        return action.name in stateProps(flow) ? `"${action.name}" is already a field of the flow's state.` : null
      }
      if (action.type === 'wireInput') {
        if (action.stateKey !== undefined && !(action.stateKey in stateProps(flow))) return `"${action.stateKey}" is not a key of the flow's state.`
        const at = locate(tree, action.nodeId)
        return at && at.list[at.index]?.kind === 'step' ? null : `"${action.nodeId}" is not a step.`
      }
      if (action.type === 'addCondition') {
        const key = action.key ?? firstInputKey(flow)
        if (!key) return 'Give the action an input field first, so the condition has something to test.'
        return key in stateProps(flow) ? null : `"${key}" is not a key of the flow's state.`
      }
      if (action.type === 'setCondition') {
        const at = locate(tree, action.nodeId)
        if (!at || at.list[at.index]?.kind !== 'condition') return `"${action.nodeId}" is not a condition.`
        if (!(action.key in stateProps(flow))) return `"${action.key}" is not a key of the flow's state.`
        return conditionExpr(action) === null ? 'That value cannot be written in a condition.' : null
      }
      if (action.type === 'moveStepInto') {
        const at = locate(tree, action.nodeId)
        const item = at?.list[at.index]
        if (!item) return `There is no step "${action.nodeId}" in "${action.action}".`
        if (place && contains(item, place.condition)) return 'A condition cannot be moved into itself.'
        return null
      }
      return null
    }
    case 'addFeature':
      if (!FEATURE_ID.test(action.id)) return 'A feature id is lower-case words joined by hyphens, or an identifier such as planMode.'
      if (action.kind !== undefined && !FEATURE_KINDS.includes(action.kind)) return `"${String(action.kind)}" is not a kind of feature.`
      return featureIds(state.draft).includes(action.id) ? `There is already a feature "${action.id}".` : null
    case 'removeFeature': {
      if (!featureOf(state.draft, action.id)) return `There is no feature "${action.id}".`
      const users = featureUsers(state.draft, action.id)
      return users.length ? `"${action.id}" is still used by ${users.join(', ')}.` : null
    }
    case 'setFeatureKind':
      if (!featureOf(state.draft, action.id)) return `There is no feature "${action.id}".`
      return FEATURE_KINDS.includes(action.kind) ? null : `"${String(action.kind)}" is not a kind of feature.`
    case 'setFeature': {
      const f = featureOf(state.draft, action.id)
      return f ? featureFieldRefusal(state.draft, f, action.field, action.value) : `There is no feature "${action.id}".`
    }
    case 'toggleFeatureRequires': {
      if (!featureOf(state.draft, action.id)) return `There is no feature "${action.id}".`
      if (action.requires === action.id) return 'A feature cannot require itself.'
      return featureIds(state.draft).includes(action.requires) ? null : `There is no feature "${action.requires}".`
    }
    case 'addTool':
      if (!IDENT.test(action.name)) return 'A tool name starts with a lower-case letter and uses letters, digits and _.'
      return names('tools').includes(action.name) ? `There is already a tool "${action.name}".` : null
    case 'removeTool':
      return toolOf(state.draft, action.name) ? null : `There is no tool "${action.name}".`
    case 'setTool': {
      if (!toolOf(state.draft, action.name)) return `There is no tool "${action.name}".`
      const v = action.value
      const empty = v === undefined || v === ''
      switch (action.field) {
        case 'description':
          return null
        case 'effect':
          return (TOOL_EFFECTS as readonly Json[]).includes(v as Json) ? null : 'An effect is read, local, review, reversible or outward.'
        case 'harness_class':
          return (HARNESS_CLASSES as readonly Json[]).includes(v as Json) ? null : 'A class is read, write, execute or network.'
        case 'output':
          return empty || v === 'data' || v === 'untrusted' ? null : 'The output is data or untrusted.'
        case 'enabled_by':
          return empty || (typeof v === 'string' && featureIds(state.draft).includes(v)) ? null : `There is no feature "${String(v)}".`
        case 'stage':
          return empty || (typeof v === 'string' && names('decisions').includes(v)) ? null : `There is no decision "${String(v)}".`
        default:
          return `"${String((action as { field: unknown }).field)}" is not a field of a tool.`
      }
    }
    case 'addCustomAction':
      if (!KEBAB.test(action.name)) return 'An action name is lower-case words joined by hyphens, such as "send-digest".'
      return names('custom_actions').includes(action.name) || names('actions').includes(action.name) ? `There is already an action "${action.name}".` : null
    case 'removeCustomAction':
      return customOf(state.draft, action.name) ? null : `There is no custom action "${action.name}".`
    case 'setCustomAction':
      if (!customOf(state.draft, action.name)) return `There is no custom action "${action.name}".`
      if (action.field === 'description') return typeof action.value === 'string' && action.value.trim() !== '' ? null : 'A custom action needs a description.'
      return action.value === undefined || action.value === 'none' || action.value === 'soft' || action.value === 'hard' ? null : 'Stop is none, soft or hard.'
    case 'toggleNeedsFeature': {
      const target = isObject(state.draft[action.section]) ? (state.draft[action.section] as { [k: string]: Json })[action.name] : undefined
      if (!isObject(target)) return `There is no ${action.section === 'actions' ? 'action' : 'custom action'} "${action.name}".`
      const has = Array.isArray(target.needs_features) && target.needs_features.includes(action.feature)
      return has || featureIds(state.draft).includes(action.feature) ? null : `There is no feature "${action.feature}".`
    }
    case 'addMailbox':
      if (!IDENT.test(action.name)) return 'A port name starts with a lower-case letter and uses letters, digits and _.'
      return names('ports').includes(action.name) ? `There is already a port "${action.name}".` : null
    case 'setMailbox': {
      const p = portOf(state.draft, action.port)
      if (!p || p.kind !== 'mailbox') return `"${action.port}" is not a mailbox port.`
      const v = action.value
      switch (action.field) {
        case 'route':
          return (MAILBOX_ROUTES as readonly Json[]).includes(v as Json) ? null : 'A route is imap, apple_mail, gmail or graph.'
        case 'read_setting':
          return typeof v === 'string' && booleanSettings(state.draft).includes(v) ? null : 'The read setting is a boolean setting of the design.'
        case 'folder':
          return v === undefined || typeof v === 'string' ? null : 'A folder is text.'
        case 'window_days':
        case 'maxThreads':
          return v === undefined || (typeof v === 'number' && Number.isInteger(v) && v > 0) ? null : 'This is a whole number above zero.'
        default:
          return `"${String((action as { field: unknown }).field)}" is not a field of a mailbox.`
      }
    }
    case 'addMailboxExclude':
    case 'removeMailboxExclude': {
      const p = portOf(state.draft, action.port)
      if (!p || p.kind !== 'mailbox') return `"${action.port}" is not a mailbox port.`
      if (action.list !== 'exclude_folders' && action.list !== 'exclude_senders') return `"${String(action.list)}" is not a list of a mailbox.`
      const value = action.value.trim()
      const has = Array.isArray(p[action.list]) && (p[action.list] as Json[]).map(String).includes(action.type === 'addMailboxExclude' ? value : action.value)
      if (action.type === 'removeMailboxExclude') return has ? null : `"${action.value}" is not in the list.`
      if (value === '') return 'Type a name first.'
      if (action.list === 'exclude_senders' && !value.includes('@')) return 'A sender is an address, or @domain for a whole domain.'
      return has ? `"${value}" is already in the list.` : null
    }
    case 'toggleBackend': {
      const model = state.draft.model
      if (!isObject(model)) return 'The design has no model.'
      if (!(BACKENDS as readonly string[]).includes(action.backend)) return `"${action.backend}" is not a backend.`
      const current = Array.isArray(model.backends) ? model.backends : []
      return current.length === 1 && current[0] === action.backend ? 'A model needs at least one backend.' : null
    }
    case 'toggleExtractor': {
      const ports = isObject(state.draft.ports) ? state.draft.ports : {}
      const target = ports[action.port]
      const extractor = ports[action.extractor]
      if (!isObject(target) || target.kind !== 'folder') return `"${action.port}" is not a folder port.`
      return isObject(extractor) && extractor.kind === 'extractor' ? null : `"${action.extractor}" is not an extractor port.`
    }
    case 'setEqualsKind':
      return whereOf(state.draft, action.decision) ? null : `"${action.decision}" has no plan to compare in.`
    default:
      return explainSectionRefusal(state, action) ?? null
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

const SCALAR_TYPES = ['string', 'boolean', 'number', 'integer']

/**
 * The values a field can take when they come from the rest of the design (a port name, a setting name) or are a fixed set,
 * or undefined when the field is free text. `path` is the field's full path in the draft.
 */
export function fieldChoices(draft: Draft, catalogue: PartCatalogue, path: readonly (string | number)[]): string[] | undefined {
  const p = path.join('.')
  const names = (key: string, only?: (v: { [k: string]: Json }) => boolean): string[] => {
    const v = draft[key]
    return isObject(v) ? Object.entries(v).filter(([, x]) => !only || (isObject(x) && only(x))).map(([k]) => k) : []
  }
  if (/^ports\.[^.]+\.root_setting$/.test(p) || /^model\.(backend|key|cap)_setting$/.test(p)) return names('settings')
  if (/^ports\.[^.]+\.format$/.test(p)) return ['word', 'pdf']
  if (/^ports\.[^.]+\.route$/.test(p)) return [...MAILBOX_ROUTES]
  if (/^ports\.[^.]+\.read_setting$/.test(p)) return booleanSettings(draft)
  if (/^judgements\.[^.]+\.source\.port$/.test(p) || /^decisions\.[^.]+\.port$/.test(p)) return names('ports', (x) => x.kind === 'folder')
  if (/^judgements\.[^.]+\.records$/.test(p) || /^decisions\.[^.]+\.plan\.records$/.test(p)) return names('records')
  if (/^decisions\.[^.]+\.of$/.test(p)) return names('decisions', (x) => x.operation === 'move')
  if (/^decisions\.[^.]+\.fingerprint$/.test(p)) return ['text', 'bytes']
  if (/^decisions\.[^.]+\.part$/.test(p)) return catalogue.parts.filter((x) => (x.codegen ?? []).some((c) => c.use === 'decision')).map((x) => `${x.id}@${x.version}`)
  if (/^actions\.[^.]+\.decision$/.test(p)) return names('decisions')
  if (/^settings\.[^.]+\.type$/.test(p)) return ['string', 'number', 'positive', 'boolean', 'enum', 'list']
  if (/properties\.[^.]+\.type$/.test(p)) return SCALAR_TYPES
  return undefined
}

/**
 * For a list of names chosen from the design or a fixed set: the names that may be in it, or undefined when the field is
 * not such a list. `ports.<p>.extractors` takes extractor ports; `model.backends` takes the schema's backends.
 */
export function listChoices(draft: Draft, path: readonly (string | number)[]): string[] | undefined {
  const p = path.join('.')
  if (p === 'model.backends') return [...BACKENDS]
  if (/^ports\.[^.]+\.extractors$/.test(p)) {
    const ports = isObject(draft.ports) ? draft.ports : {}
    return Object.entries(ports).filter(([, x]) => isObject(x) && x.kind === 'extractor').map(([k]) => k)
  }
  return undefined
}

/** How a decision's part asks for approval (`none`, `built_in`, `caller`), or undefined for a part the catalogue lacks. */
export function partApproval(catalogue: PartCatalogue, partRef: string): CataloguePart['approval'] | undefined {
  const id = partRef.split('@')[0]
  return catalogue.parts.find((x) => x.id === id)?.approval
}

export interface ExportCheck {
  framework: string
  ok: boolean
  /** Problems that only exist because of this target (a part not supported there, a hand-written step). */
  reasons: DesignIssue[]
}

/**
 * For each framework: can the design be exported there? The reasons are the validator's `exportTo` problems that the plain
 * check does not already have, so a design that is wrong everywhere is not reported as unsupported everywhere.
 */
export function exportChecks(draft: Draft, catalogue: PartCatalogue): ExportCheck[] {
  const base = validateDraft(draft, catalogue).issues
  const key = (i: DesignIssue) => `${i.path}\u0000${i.message}`
  const known = new Set(base.map(key))
  // a design that does not pass the check is never reported as exportable: the export rules may not even have run
  if (base.length > 0) return FRAMEWORKS.map((framework) => ({ framework, ok: false, reasons: [{ path: '(design)', message: 'Fix the problems in the design first: it cannot be exported as it is.' }] }))
  return FRAMEWORKS.map((framework) => {
    const reasons = validateDraft(draft, catalogue, [framework]).issues.filter((i) => !known.has(key(i)))
    return { framework, ok: reasons.length === 0, reasons }
  })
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
  const broken = unreadableShape(value)
  if (broken) return { ok: false, message: `This file cannot be opened: ${broken}. Your design is unchanged.` }
  return { ok: true, draft: value }
}

/** What the screen could not draw: anything else wrong with a design is opened and listed by the check. */
function unreadableShape(design: Record<string, unknown>): string | undefined {
  const entries = (value: unknown): [string, unknown][] => (isObject(value) ? Object.entries(value) : Array.isArray(value) ? value.map((v, i) => [String(i), v]) : [])
  for (const key of ['actions', 'decisions'] as const) {
    for (const [name, v] of entries(design[key])) {
      if (!isObject(v)) return `${key}.${name} is not an object`
      if (key === 'decisions' && v['part'] !== undefined && typeof v['part'] !== 'string') return `${key}.${name}.part is not text`
      const flow = v['flow']
      if (!isObject(flow)) continue
      for (const list of ['nodes', 'edges'] as const) {
        const items = flow[list]
        if (items === undefined) continue
        if (!Array.isArray(items)) return `${key}.${name}.flow.${list} is not a list`
        for (const [i, item] of items.entries()) {
          if (!isObject(item)) return `${key}.${name}.flow.${list}[${i}] is not an object`
          for (const field of list === 'nodes' ? ['id'] : ['from', 'to']) {
            const id = item[field]
            if (id !== undefined && typeof id !== 'string') return `${key}.${name}.flow.${list}[${i}].${field} is not text`
            if (typeof id === 'string' && id in Object.prototype) return `"${id}" cannot be used as a step id`
          }
        }
      }
    }
  }
  return undefined
}

export { formatPath }
