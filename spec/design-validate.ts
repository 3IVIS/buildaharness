/**
 * Checks an app design file (design-schema.ts) and reads its references against the part descriptions
 * (`packages/nodes/parts.json`, passed in as `PartCatalogue`: this package sits below the one that holds them).
 *
 * Every problem is an `{ path, message }` with the design path of the cause; nothing is repaired or dropped. The first
 * version accepts only what a generator can turn into straight-line code: actions that are one path, or an if/else, of
 * steps that are shared parts. Anything else is refused, never approximated.
 */
import { AppDesign } from './design-schema.js'
import type { AppDesign as AppDesignType, DesignDecision, DesignFolderPort, DesignJudgement, DesignMoveDecision } from './design-schema.js'

export interface DesignIssue {
  /** Where in the design: `actions.review.flow.nodes[2].config.judgement`. */
  path: string
  message: string
}

export type DesignResult = { ok: true; design: AppDesignType } | { ok: false; issues: DesignIssue[] }

// ---------------------------------------------------------------------------
// What the validator needs to know of the part descriptions
// ---------------------------------------------------------------------------

/** The part of a description (`PartDescription` of @buildaharness/nodes) this check reads; the real one is assignable to it. */
export interface CataloguePart {
  id: string
  version: number
  role: 'step' | 'wiring' | 'helper'
  /** In words; `'0'` means no model call. */
  modelCalls: string
  approval: 'none' | 'built_in' | 'caller'
  ports: { name: string; type?: string; required: boolean }[]
  operations: { export: string; method?: string; input?: unknown; output?: unknown }[]
  /** Per framework: `full`, `partial` or `missing`. */
  support?: Record<string, string>
  /** The reviewed code templates a generator has for the part. A part with none cannot be used in a design. */
  codegen?: CodegenEntry[]
}

/** One code template of a part (`PartCodegen` of @buildaharness/nodes). */
export interface CodegenEntry {
  template: string
  use: 'step' | 'decision'
  operation: string
  config?: Record<string, 'folder_port' | 'judgement'>
  supplied?: string[]
  provides: string[]
}

export interface PartCatalogue {
  parts: readonly CataloguePart[]
}

export interface ValidateOptions {
  /** Also apply the refusals of exporting to these frameworks: a part that is `missing` there, a hand-written step. */
  exportTo?: readonly string[]
}

// ---------------------------------------------------------------------------
// What the generator has a reviewed code template for: read from `codegen` of the part descriptions
// ---------------------------------------------------------------------------

/** The step templates of a part by operation, as the description gives them. */
const stepTemplates = (part: CataloguePart): Record<string, CodegenEntry> =>
  Object.fromEntries((part.codegen ?? []).filter((c) => c.use === 'step').map((c) => [c.operation, c]))

/** The decision template of a part, if it has one. */
const decisionTemplate = (part: CataloguePart): CodegenEntry | undefined => (part.codegen ?? []).find((c) => c.use === 'decision')

const RESERVED_ACTIONS = ['config', 'help', 'version', 'resolve', 'answer']
const RESERVED_NAMES = ['constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']
const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
]
const CONDITION = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=)\s*(true|false|-?\d+(\.\d+)?|'[^']*'|"[^"]*")$/
const STATE_REF = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]*)$/
const SUPPORTED_NODE_TYPES = ['input', 'output', 'registered_node', 'condition', 'transform']
/** Folders a move may never use, in any spelling of case. */
const NEVER_MOVE_INTO = ['node_modules', '.git', '.pending-actions', '.undo-log', '.changes']

// ---------------------------------------------------------------------------
// Reading zod's report
// ---------------------------------------------------------------------------

interface ZodIssueLike {
  code: string
  path: (string | number)[]
  message: string
  keys?: string[]
  unionErrors?: { issues: ZodIssueLike[] }[]
}

/** `actions.review.flow.nodes[2].type` */
export function formatPath(path: readonly (string | number)[]): string {
  return path.reduce<string>((out, part) => (typeof part === 'number' ? `${out}[${part}]` : out ? `${out}.${part}` : String(part)), '') || '(design)'
}

function readable(issue: ZodIssueLike): DesignIssue[] {
  const path = formatPath(issue.path)
  if (issue.code === 'unrecognized_keys') {
    const keys = (issue.keys ?? []).map((k) => `"${k}"`).join(', ')
    return [{ path, message: `unknown key ${keys}: the format does not have it, so it would do nothing. Remove it, or fix the spelling.` }]
  }
  if (issue.code === 'invalid_union' && issue.unionErrors?.length) {
    // The member that went furthest is the one the author meant.
    const best = [...issue.unionErrors].sort((a, b) => Math.min(...b.issues.map((i) => i.path.length)) - Math.min(...a.issues.map((i) => i.path.length)) || a.issues.length - b.issues.length)[0]!
    return best.issues.flatMap(readable)
  }
  if (issue.code === 'invalid_type' && issue.message === 'Required') return [{ path, message: 'is required' }]
  return [{ path, message: issue.message }]
}

/** Keys in `raw` that `parsed` no longer has: zod drops them silently from objects that are not strict. */
function droppedKeys(raw: unknown, parsed: unknown, path: (string | number)[], out: DesignIssue[]): void {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    raw.forEach((item, i) => droppedKeys(item, parsed[i], [...path, i], out))
  } else if (isObject(raw) && isObject(parsed)) {
    for (const key of Object.keys(raw)) {
      if (!(key in parsed)) out.push({ path: formatPath([...path, key]), message: `unknown key "${key}": the flow format drops it silently, so it would do nothing. Remove it, or fix the spelling.` })
      else droppedKeys(raw[key], parsed[key], [...path, key], out)
    }
  }
}

const unsupportedType = (type: string): string =>
  `"${type}" is not supported in an app design. Supported: ${SUPPORTED_NODE_TYPES.join(', ')} (a step is a registered_node of a shared part).`

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const asObject = (x: unknown): Record<string, unknown> => (isObject(x) ? x : {})
const asArray = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase()

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

/** The shape alone: what an editor can check before it has the part descriptions. */
export function validateDesignShape(raw: unknown): DesignResult {
  // A node type a design cannot hold is the whole problem; its other keys would only add noise.
  const unsupported: DesignIssue[] = []
  for (const [name, action] of Object.entries(asObject(asObject(raw).actions))) {
    asArray(asObject(asObject(action).flow).nodes).forEach((n, i) => {
      const type = asObject(n).type
      if (typeof type === 'string' && !SUPPORTED_NODE_TYPES.includes(type)) {
        unsupported.push({ path: `actions.${name}.flow.nodes[${i}].type`, message: unsupportedType(type) })
      }
    })
  }
  if (unsupported.length) return { ok: false, issues: unsupported }
  const parsed = AppDesign.safeParse(raw)
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.flatMap((i) => readable(i as unknown as ZodIssueLike)) }
  const dropped: DesignIssue[] = []
  droppedKeys(asObject(raw).actions, parsed.data.actions, ['actions'], dropped)
  if (dropped.length) return { ok: false, issues: dropped }
  return { ok: true, design: parsed.data }
}

/** The shape, then every rule that reads one part of the design against another or against the part descriptions. */
export function validateDesign(raw: unknown, catalogue: PartCatalogue, options: ValidateOptions = {}): DesignResult {
  const shaped = validateDesignShape(raw)
  if (!shaped.ok) return shaped
  const issues: DesignIssue[] = []
  new Checker(shaped.design, raw, catalogue, options, issues).run()
  return issues.length ? { ok: false, issues } : shaped
}

/** One line per problem: `path: message`. */
export function formatIssues(issues: readonly DesignIssue[]): string {
  return issues.map((i) => `${i.path}: ${i.message}`).join('\n')
}

/** Throws one error naming every problem; returns the design otherwise. */
export function assertValidDesign(raw: unknown, catalogue: PartCatalogue, options: ValidateOptions = {}): AppDesignType {
  const result = validateDesign(raw, catalogue, options)
  if (!result.ok) throw new Error(`The design is not valid:\n${formatIssues(result.issues)}`)
  return result.design
}

interface LooseNode {
  id: string
  type: string
  node_id?: string
  node_version?: number
  config?: Record<string, unknown>
  input_map?: Record<string, string>
  output_map?: Record<string, string>
  output_schema?: Record<string, unknown>
  branches?: { condition: { type: string; expr?: string }; target: string }[]
  default_target?: string
  mode?: string
  mapping?: { from: string; to: string }[]
}

interface LooseEdge { type: string; from: string; to: string }

/** Where a state key's documents were listed from: the folder port. */
type Origin = { port: string }

class Checker {
  constructor(
    private readonly d: AppDesignType,
    private readonly raw: unknown,
    private readonly catalogue: PartCatalogue,
    private readonly options: ValidateOptions,
    private readonly issues: DesignIssue[],
  ) {}

  private bad(path: string, message: string): void {
    this.issues.push({ path, message })
  }

  private part(id: string): CataloguePart | undefined {
    return this.catalogue.parts.find((p) => p.id === id)
  }

  private folderPort(name: string): DesignFolderPort | undefined {
    const p = this.d.ports?.[name]
    return p?.kind === 'folder' ? p : undefined
  }

  run(): void {
    this.secrets()
    this.names()
    this.settings()
    this.model()
    this.ports()
    this.records()
    this.judgements()
    this.decisions()
    this.appSteps()
    for (const [name, action] of Object.entries(this.d.actions)) this.action(name, action)
    this.exportRules()
  }

  // -- names and secrets -------------------------------------------------------

  private secrets(): void {
    const walk = (value: unknown, path: (string | number)[]): void => {
      if (typeof value === 'string') {
        if (SECRET_PATTERNS.some((p) => p.test(value))) this.bad(formatPath(path), 'looks like a secret value. A design never holds one: make it a setting with `secret: true` and give it to the app at run time.')
      } else if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, i]))
      else if (isObject(value)) for (const [k, v] of Object.entries(value)) walk(v, [...path, k])
    }
    walk(this.raw, [])
  }

  private names(): void {
    const groups: [string, string[]][] = [
      ['settings', Object.keys(this.d.settings)],
      ['ports', Object.keys(this.d.ports ?? {})],
      ['records', Object.keys(this.d.records ?? {})],
      ['judgements', Object.keys(this.d.judgements ?? {})],
      ['decisions', Object.keys(this.d.decisions ?? {})],
      ['app_steps', Object.keys(this.d.app_steps ?? {})],
    ]
    for (const [group, names] of groups) {
      const seen = new Map<string, string>()
      for (const name of names) {
        if (RESERVED_NAMES.includes(name)) this.bad(`${group}.${name}`, `"${name}" is a reserved word in generated code. Choose another name.`)
        const key = kebab(name)
        const other = seen.get(key)
        if (other) this.bad(`${group}.${name}`, `collides with "${other}": both would be written to the same file name. Rename one.`)
        seen.set(key, name)
      }
    }
    for (const name of Object.keys(this.d.actions)) {
      if (RESERVED_ACTIONS.includes(name)) this.bad(`actions.${name}`, `"${name}" is a command the app already has (${RESERVED_ACTIONS.join(', ')}). Choose another name.`)
    }
  }

  // -- settings and model ------------------------------------------------------

  private settings(): void {
    const prefix = `${this.d.identity.envPrefix}_`
    for (const [name, s] of Object.entries(this.d.settings)) {
      const at = `settings.${name}`
      if (s.type === 'enum') {
        if (!s.choices) this.bad(`${at}.choices`, 'an enum setting needs its choices')
        else if (s.default !== undefined && !s.choices.includes(String(s.default))) this.bad(`${at}.default`, `"${String(s.default)}" is not one of the choices (${s.choices.join(', ')})`)
      } else if (s.choices) this.bad(`${at}.choices`, 'only an enum setting has choices')
      if (s.default !== undefined) {
        const want = { string: 'string', enum: 'string', number: 'number', positive: 'number', boolean: 'boolean', list: 'array' }[s.type]
        const got = Array.isArray(s.default) ? 'array' : typeof s.default
        if (got !== want) this.bad(`${at}.default`, `a ${s.type} setting needs a default that is a ${want}, not a ${got}`)
        else if (s.type === 'positive' && !((s.default as number) > 0)) this.bad(`${at}.default`, 'a positive setting needs a default above zero')
      }
      if (s.secret && s.default !== undefined) this.bad(`${at}.default`, 'a secret setting has no default: a value in the design would be published with it')
      if (s.secret && s.type !== 'string') this.bad(`${at}.type`, 'a secret setting is a string')
      if (s.env && !s.env.startsWith(prefix)) this.bad(`${at}.env`, `must start with ${prefix}, the identity's envPrefix`)
    }
  }

  private model(): void {
    const m = this.d.model
    const callsModel = Object.keys(this.d.judgements ?? {}).length > 0
    if (!m) {
      if (callsModel) this.bad('model', 'the design has judgements, which call a model, but no `model` with a spending cap setting')
      return
    }
    const setting = (key: string, field: string) => {
      const s = this.d.settings[key]
      if (!s) this.bad(`model.${field}`, `"${key}" is not a setting`)
      return s
    }
    const backend = setting(m.backend_setting, 'backend_setting')
    if (backend) {
      if (backend.type !== 'enum') this.bad('model.backend_setting', `"${m.backend_setting}" must be an enum setting`)
      else if (backend.choices && [...backend.choices].sort().join() !== [...m.backends].sort().join()) {
        this.bad('model.backend_setting', `its choices (${backend.choices.join(', ')}) must be the model's backends (${m.backends.join(', ')})`)
      }
    }
    const key = setting(m.key_setting, 'key_setting')
    if (key && !(key.type === 'string' && key.secret)) this.bad('model.key_setting', `"${m.key_setting}" must be a string setting with secret: true`)
    const cap = setting(m.cap_setting, 'cap_setting')
    if (cap && cap.type !== 'positive') this.bad('model.cap_setting', `"${m.cap_setting}" must be a positive setting: the spending cap in dollars`)
  }

  // -- ports, records, judgements ---------------------------------------------

  private ports(): void {
    for (const [name, p] of Object.entries(this.d.ports ?? {})) {
      const at = `ports.${name}`
      if (p.kind === 'extractor') continue
      const root = this.d.settings[p.root_setting]
      if (!root) this.bad(`${at}.root_setting`, `"${p.root_setting}" is not a setting`)
      else if (root.type !== 'string') this.bad(`${at}.root_setting`, `"${p.root_setting}" must be a string setting: the folder`)
      if (new Set(p.extensions).size !== p.extensions.length) this.bad(`${at}.extensions`, 'an extension is listed twice')
      for (const ref of p.extractors ?? []) {
        const e = this.d.ports?.[ref]
        if (!e || e.kind !== 'extractor') this.bad(`${at}.extractors`, `"${ref}" is not an extractor port`)
        else if (p.extensions.includes(e.extension)) this.bad(`${at}.extractors`, `${e.extension} is both read by the library (extensions) and by "${ref}": give it to one`)
      }
      for (const f of p.skipFolders ?? []) if (/[/\\]/.test(f) || f === '..') this.bad(`${at}.skipFolders`, `"${f}" must be a folder name, not a path`)
    }
  }

  private records(): void {
    for (const [name, r] of Object.entries(this.d.records ?? {})) {
      const users = Object.values(this.d.judgements ?? {}).filter((j) => j.records === name)
      if (users.length && !r.persist) this.bad(`records.${name}.persist`, 'a judgement keeps its answers here, and running again skips what is judged: that needs persist: true')
    }
  }

  private judgements(): void {
    for (const [name, j] of Object.entries(this.d.judgements ?? {})) {
      const at = `judgements.${name}`
      if (!this.folderPort(j.source.port)) this.bad(`${at}.source.port`, `"${j.source.port}" is not a folder port. Outside text reaches a model only from a folder port, whose documents are wrapped.`)
      if (!this.d.records?.[j.records]) this.bad(`${at}.records`, `"${j.records}" is not in records`)
      const props = j.entry.properties
      if (!props[j.id_field]) this.bad(`${at}.id_field`, `"${j.id_field}" is not a property of the entry`)
      else if (props[j.id_field]!.type !== 'string') this.bad(`${at}.id_field`, 'the id field must be a string property')
      for (const r of j.entry.required ?? []) if (!props[r]) this.bad(`${at}.entry.required`, `"${r}" is not a property`)
      const scalar = (p: { type: string; enum?: unknown; maxLength?: number }, where: string): void => {
        if (p.maxLength !== undefined && (p.type !== 'string' || p.enum)) this.bad(`${where}.maxLength`, 'a length limit is for a string without `enum`')
      }
      for (const [key, p] of Object.entries(props)) {
        if (p.type !== 'array') {
          scalar(p, `${at}.entry.properties.${key}`)
          continue
        }
        for (const [k, q] of Object.entries(p.items.properties)) scalar(q, `${at}.entry.properties.${key}.items.properties.${k}`)
        for (const r of p.items.required ?? []) if (!p.items.properties[r]) this.bad(`${at}.entry.properties.${key}.items.required`, `"${r}" is not a property`)
      }
      if (!(j.entry.required ?? []).includes(j.id_field)) this.bad(`${at}.entry.required`, `must list "${j.id_field}": an answer that does not say which document it is about is no use`)
    }
  }

  // -- decisions ---------------------------------------------------------------

  private partRef(ref: string, at: string): CataloguePart | undefined {
    const [id = '', version] = ref.split('@')
    const part = this.part(id)
    if (!part) {
      this.bad(at, `unknown part "${id}". The part descriptions have: ${this.catalogue.parts.filter((p) => p.role === 'step').map((p) => p.id).join(', ')}.`)
      return undefined
    }
    if (version !== undefined && Number(version) !== part.version) this.bad(at, `"${id}" is at version ${part.version}, not ${version}`)
    return part
  }

  /** The ids of the parts that have a code template of this use. */
  private templateParts(use: 'step' | 'decision'): string[] {
    return this.catalogue.parts.filter((p) => (p.codegen ?? []).some((c) => c.use === use)).map((p) => p.id)
  }

  private decisions(): void {
    const decisions = this.d.decisions ?? {}
    for (const [name, dec] of Object.entries(decisions)) {
      const at = `decisions.${name}`
      const part = this.partRef(dec.part, `${at}.part`)
      const template = part && decisionTemplate(part)
      if (part && !template) this.bad(`${at}.part`, `"${part.id}" has no code template as a decision (available: ${this.templateParts('decision').join(', ')})`)
      if (part && template) {
        if (part.approval !== 'built_in') this.bad(`${at}.part`, `"${part.id}" is not an approval step, so a person would not see what it does first`)
        if (!part.operations.some((o) => o.export === template.operation)) this.bad(`${at}.part`, `"${part.id}" has no operation ${template.operation}`)
        this.requiredPorts(part, template.provides, `${at}.part`)
      }
      if (dec.operation === 'undo') {
        const of = decisions[dec.of]
        if (!of) this.bad(`${at}.of`, `"${dec.of}" is not a decision`)
        else if (of.operation !== 'move') this.bad(`${at}.of`, `"${dec.of}" is not a move: only a move has an undo`)
        continue
      }
      this.moveDecision(name, dec)
      const undone = Object.values(decisions).some((o) => o.operation === 'undo' && o.of === name)
      if (!undone && !dec.irreversible) this.bad(at, 'this changes files and nothing undoes it. Add an undo decision with `of`, or say `irreversible: true`.')
    }
  }

  private moveDecision(name: string, dec: DesignMoveDecision): void {
    const at = `decisions.${name}`
    const folder = this.folderPort(dec.port)
    if (!folder) this.bad(`${at}.port`, `"${dec.port}" is not a folder port`)
    else if ((folder.extractors?.length ?? 0) > 0 && dec.fingerprint !== 'bytes') {
      this.bad(`${at}.fingerprint`, `"${dec.port}" holds Word or PDF files: a text fingerprint would not notice every change. Use "bytes".`)
    }
    const { plan } = dec
    if (!this.d.records?.[plan.records]) this.bad(`${at}.plan.records`, `"${plan.records}" is not in records`)
    const judged = Object.values(this.d.judgements ?? {}).filter((j) => j.records === plan.records)
    const field = plan.where.field
    for (const j of judged) {
      const prop = j.entry.properties[field]
      if (!prop) this.bad(`${at}.plan.where.field`, `"${field}" is not a property of the entries kept in "${plan.records}"`)
      else if (prop.type === 'array') this.bad(`${at}.plan.where.field`, `"${field}" is a list, which cannot be compared with a value`)
      else if (typeof plan.where.equals !== (prop.type === 'integer' ? 'number' : prop.type)) this.bad(`${at}.plan.where.equals`, `"${field}" is a ${prop.type}, so it cannot be compared with ${JSON.stringify(plan.where.equals)}`)
    }
    if (judged.length === 0) this.bad(`${at}.plan.records`, `no judgement keeps its answers in "${plan.records}"`)
    this.destination(plan.to, `${at}.plan.to`)
    const first = plan.to.split('/')[0]!
    if (folder && !(folder.skipFolders ?? []).some((f) => f.toLowerCase() === first.toLowerCase())) {
      this.bad(`${at}.plan.to`, `"${first}" must be in the skipFolders of "${dec.port}": otherwise a moved document is listed, and judged, again`)
    }
  }

  private destination(to: string, at: string): void {
    const shape = /^([^/{}]+\/)+\{id\}$/
    if (!shape.test(to)) {
      this.bad(at, 'must be one or more folder names and then {id}, such as "needs-action/{id}": a destination folder is always named, and {id} is the document\'s own path')
      return
    }
    const segments = to.split('/').slice(0, -1)
    const skip = new Set(NEVER_MOVE_INTO.map((s) => s.toLowerCase()))
    for (const s of segments) {
      if (s === '.' || s === '..' || s.startsWith('.')) this.bad(at, `"${s}" is a hidden or relative name: the destination must stay a plain folder inside the folder`)
      else if (/[\u0000-\u001f\u007f\\]/.test(s) || /[. ]$/.test(s) || s.length > 255) this.bad(at, `"${s}" is not a name every system accepts`)
      else if (skip.has(s.toLowerCase())) this.bad(at, `"${s}" is a folder the app never moves into`)
    }
    if (to.length > 200) this.bad(at, 'is too long')
  }

  private appSteps(): void {
    for (const [name, step] of Object.entries(this.d.app_steps ?? {})) {
      for (const r of step.output.required ?? []) if (!step.output.properties[r]) this.bad(`app_steps.${name}.output.required`, `"${r}" is not a property`)
    }
  }

  // -- actions and flows -------------------------------------------------------

  private requiredPorts(part: CataloguePart, provided: readonly string[], at: string): void {
    for (const port of part.ports) {
      if (port.required && port.type !== undefined && !provided.includes(port.type)) {
        this.bad(at, `"${part.id}" needs its port "${port.name}" (${port.type}), which a design cannot provide`)
      }
    }
  }

  /** State keys that hold paths skipped by a listing, per action being checked (decision plans read it after). */
  private taintedKeys = new Map<string, boolean>()

  private action(name: string, action: AppDesignType['actions'][string]): void {
    const at = `actions.${name}`
    const flow = action.flow
    this.taintedKeys = new Map()
    if (flow.id !== name) this.bad(`${at}.flow.id`, `must be "${name}", the action's name`)
    for (const key of ['agents', 'tools', 'memory_stores', 'model_defaults', 'flow_config', 'harness_meta', 'runtime_hints'] as const) {
      const v = (flow as Record<string, unknown>)[key]
      if (v !== undefined) this.bad(`${at}.flow.${key}`, `an app design does not use ${key}: ${key === 'model_defaults' ? 'the model comes from `model`' : 'it is not supported yet'}`)
    }

    const nodes = flow.nodes as unknown as LooseNode[]
    nodes.forEach((n, i) => {
      if (!SUPPORTED_NODE_TYPES.includes(n.type)) {
        this.bad(`${at}.flow.nodes[${i}].type`, unsupportedType(n.type))
      }
    })
    if (nodes.some((n) => !SUPPORTED_NODE_TYPES.includes(n.type))) return

    const byId = new Map<string, LooseNode>()
    nodes.forEach((n, i) => {
      if (byId.has(n.id)) this.bad(`${at}.flow.nodes[${i}].id`, `"${n.id}" is used twice`)
      byId.set(n.id, n)
    })
    const inputs = nodes.filter((n) => n.type === 'input')
    if (inputs.length !== 1) {
      this.bad(`${at}.flow.nodes`, `must have exactly one input node, has ${inputs.length}`)
      return
    }
    if (!nodes.some((n) => n.type === 'output')) this.bad(`${at}.flow.nodes`, 'must have an output node')

    // edges
    const next = new Map<string, string[]>()
    const edges = flow.edges as unknown as LooseEdge[]
    edges.forEach((e, i) => {
      if (e.type !== 'direct') {
        this.bad(`${at}.flow.edges[${i}].type`, 'a conditional edge is not supported: use a condition node')
        return
      }
      for (const end of ['from', 'to'] as const) if (!byId.has(e[end])) this.bad(`${at}.flow.edges[${i}].${end}`, `"${e[end]}" is not a node`)
      next.set(e.from, [...(next.get(e.from) ?? []), e.to])
    })
    for (const n of nodes) {
      const out = next.get(n.id) ?? []
      if (n.type === 'output' && out.length) this.bad(`${at}.flow.edges`, `the output node "${n.id}" has an edge leaving it`)
      if (n.type === 'condition') {
        if (out.length) this.bad(`${at}.flow.edges`, `the condition "${n.id}" sends to its targets, not by an edge: remove the edge from it`)
        const targets = [n.branches?.[0]?.target, n.default_target]
        targets.forEach((t) => { if (t === undefined || !byId.has(t)) this.bad(`${at}.flow.nodes`, `the condition "${n.id}" sends to "${String(t)}", which is not a node`) })
        next.set(n.id, targets.filter((t): t is string => t !== undefined && byId.has(t)))
      } else if (n.type !== 'output' && out.length !== 1) {
        this.bad(`${at}.flow.edges`, `"${n.id}" must have exactly one edge leaving it (straight line, or an if/else through a condition), has ${out.length}`)
      }
    }
    if (this.issues.some((i) => i.path.startsWith(`${at}.flow.edges`) || i.path.startsWith(`${at}.flow.nodes`))) return

    // order: reachable from the input, no cycle
    const order: string[] = []
    const state = new Map<string, 'open' | 'done'>()
    let cyclic = false
    const visit = (id: string): void => {
      const s = state.get(id)
      if (s === 'done') return
      if (s === 'open') { cyclic = true; return }
      state.set(id, 'open')
      for (const t of next.get(id) ?? []) visit(t)
      state.set(id, 'done')
      order.unshift(id)
    }
    visit(inputs[0]!.id)
    if (cyclic) { this.bad(`${at}.flow.edges`, 'the flow loops back on itself; only one path or an if/else is supported'); return }
    for (const n of nodes) if (!state.has(n.id)) this.bad(`${at}.flow.nodes`, `"${n.id}" cannot be reached from the input`)

    const stateProps = asObject(asObject(flow.state_schema).properties)
    const stateType = (key: string): unknown => asObject(stateProps[key]).type
    const preds = new Map<string, string[]>()
    for (const [from, tos] of next) for (const to of tos) preds.set(to, [...(preds.get(to) ?? []), from])

    const written = new Map<string, Set<string>>()
    const origins = new Map<string, Origin>()
    const incoming = (id: string): Set<string> => {
      const ps = (preds.get(id) ?? []).filter((p) => written.has(p))
      if (ps.length === 0) return new Set()
      return new Set([...written.get(ps[0]!)!].filter((k) => ps.every((p) => written.get(p)!.has(k))))
    }

    for (const id of order) {
      const n = byId.get(id)!
      const index = nodes.indexOf(n)
      const nat = `${at}.flow.nodes[${index}]`
      const known = incoming(id)
      const out = new Set(known)
      const read = (ref: string, field: string): string | undefined => {
        const m = STATE_REF.exec(ref)
        if (!m) { this.bad(`${nat}.${field}`, `"${ref}" must read one state key, as $.state.<key>`); return undefined }
        const key = m[1]!
        if (!stateProps[key]) this.bad(`${nat}.${field}`, `"${key}" is not in the flow's state_schema`)
        else if (!known.has(key)) this.bad(`${nat}.${field}`, `"${key}" has not been set by the input or an earlier step on every path to here`)
        return key
      }

      if (n.type === 'input') {
        const schema = n.output_schema ?? {}
        const keys = Object.keys(asObject(schema.properties))
        for (const k of keys) {
          out.add(k)
          if (!stateProps[k]) this.bad(`${nat}.output_schema.properties.${k}`, `"${k}" is not in the flow's state_schema`)
          else if (!typesAgree(asObject(asObject(schema.properties)[k]).type, stateType(k))) this.bad(`${nat}.output_schema.properties.${k}`, `is a ${String(asObject(asObject(schema.properties)[k]).type)} but the state says ${JSON.stringify(stateType(k))}`)
        }
        this.inputSchema(schema, `${nat}.output_schema`)
      } else if (n.type === 'condition') {
        if ((n.branches?.length ?? 0) !== 1) this.bad(`${nat}.branches`, 'an if/else has exactly one branch and a default_target')
        const b = n.branches?.[0]
        if (b?.condition.type !== 'expr') this.bad(`${nat}.branches[0].condition`, 'a condition is a simple comparison (type "expr"); code (fn_ref) is not supported')
        else {
          const m = CONDITION.exec(b.condition.expr ?? '')
          if (!m) this.bad(`${nat}.branches[0].condition.expr`, `"${b.condition.expr ?? ''}" is not a simple comparison. Use $.state.<key> == or != true, false, a number or a quoted word.`)
          else read(`$.state.${m[1]!}`, 'branches[0].condition.expr')
        }
      } else if (n.type === 'transform') {
        if (n.mode !== 'mapping' || !n.mapping?.length) this.bad(`${nat}.mode`, 'a transform is supported only in "mapping" mode with a `mapping` list')
        for (const [m, pair] of (n.mapping ?? []).entries()) {
          const from = read(pair.from, `mapping[${m}].from`)
          const to = STATE_REF.exec(pair.to)?.[1]
          if (!to || !stateProps[to]) this.bad(`${nat}.mapping[${m}].to`, `"${pair.to}" must be $.state.<key> with the key in the state_schema`)
          else {
            if (from && !typesAgree(stateType(from), stateType(to))) this.bad(`${nat}.mapping[${m}]`, `copies a ${JSON.stringify(stateType(from))} into a ${JSON.stringify(stateType(to))}`)
            if (from && this.taintedKeys.get(from)) this.taintedKeys.set(to, true)
            if (from && origins.has(from)) origins.set(to, origins.get(from)!)
            out.add(to)
          }
        }
        if (n.output_map) this.bad(`${nat}.output_map`, 'use `mapping` in a transform')
      } else if (n.type === 'registered_node') {
        this.step(n, nat, read, stateProps, stateType, origins, out)
      }
      written.set(id, out)
    }

    // the result and the decision
    const ends = nodes.filter((n) => n.type === 'output').map((n) => written.get(n.id)).filter((s): s is Set<string> => s !== undefined)
    for (const key of action.returns ?? []) {
      if (!stateProps[key]) this.bad(`${at}.returns`, `"${key}" is not in the flow's state_schema`)
      else if (ends.some((s) => !s.has(key))) this.bad(`${at}.returns`, `"${key}" is not set on every path to the output`)
    }
    if (action.decision) {
      const dec = this.d.decisions?.[action.decision]
      if (!dec) this.bad(`${at}.decision`, `"${action.decision}" is not in decisions`)
      else if (dec.operation === 'move') {
        const key = dec.plan.from_state
        if (!stateProps[key]) this.bad(`${at}.decision`, `the plan of "${action.decision}" reads "${key}", which is not in this flow's state_schema`)
        else if (ends.some((s) => !s.has(key))) this.bad(`${at}.decision`, `the plan of "${action.decision}" reads "${key}", which is not set on every path to the output`)
        else if (this.taintedKeys.get(key)) this.bad(`${at}.decision`, `"${key}" holds the paths a listing skipped: they are never used to plan a move`)
        else if (origins.get(key)?.port !== dec.port) this.bad(`${at}.decision`, `"${key}" must be the documents listed from the folder port "${dec.port}"`)
      }
    }
  }

  private inputSchema(schema: Record<string, unknown>, at: string): void {
    const props = asObject(schema.properties)
    for (const [k, v] of Object.entries(props)) {
      const p = asObject(v)
      if (!['string', 'boolean', 'number', 'integer'].includes(String(p.type))) this.bad(`${at}.properties.${k}.type`, 'an action input is a string, boolean, number or integer')
      for (const extra of Object.keys(p)) if (!['type', 'enum', 'description'].includes(extra)) this.bad(`${at}.properties.${k}.${extra}`, `"${extra}" is not supported in an action input`)
    }
    if (schema.type !== undefined && schema.type !== 'object') this.bad(`${at}.type`, 'must be "object"')
    for (const key of Object.keys(schema)) if (!['type', 'properties', 'required', 'additionalProperties'].includes(key)) this.bad(`${at}.${key}`, `"${key}" is not supported in an action input`)
  }

  private step(
    n: LooseNode,
    at: string,
    read: (ref: string, field: string) => string | undefined,
    stateProps: Record<string, unknown>,
    stateType: (key: string) => unknown,
    origins: Map<string, Origin>,
    out: Set<string>,
  ): void {
    const nodeId = n.node_id ?? ''
    if (nodeId.startsWith('app.')) {
      const name = nodeId.slice(4)
      const step = this.d.app_steps?.[name]
      if (!step) this.bad(`${at}.node_id`, `"${nodeId}" is not an app step: declare "${name}" in app_steps`)
      else {
        for (const [key, ref] of Object.entries(n.input_map ?? {})) {
          if (!step.input.properties[key]) this.bad(`${at}.input_map.${key}`, `"${key}" is not an input of the app step`)
          read(ref, `input_map.${key}`)
        }
        for (const [field, key] of Object.entries(n.output_map ?? {})) {
          if (!step.output.properties[field]) this.bad(`${at}.output_map.${field}`, `"${field}" is not an output of the app step`)
          if (!stateProps[key]) this.bad(`${at}.output_map.${field}`, `"${key}" is not in the flow's state_schema`)
          else out.add(key)
        }
      }
      return
    }

    const part = this.part(nodeId)
    if (!part) {
      this.bad(`${at}.node_id`, `unknown part "${nodeId}". Steps available: ${this.catalogue.parts.filter((p) => p.role === 'step').map((p) => p.id).join(', ')}.`)
      return
    }
    if (n.node_version !== part.version) this.bad(`${at}.node_version`, `"${part.id}" is at version ${part.version}, not ${n.node_version}`)
    if (part.role !== 'step') {
      this.bad(`${at}.node_id`, `"${part.id}" is a ${part.role} part, added by the generator from the design: it is not a step of a flow`)
      return
    }
    if (part.approval === 'built_in' || part.approval === 'caller') {
      this.bad(`${at}.node_id`, `"${part.id}" changes things. Do it through a decision, which shows it to a person first, not as a step.`)
      return
    }
    const config = n.config ?? {}
    const operation = String(config.operation ?? '')
    const templates = stepTemplates(part)
    const template = templates[operation]
    if (Object.keys(templates).length === 0) {
      this.bad(`${at}.node_id`, `"${part.id}" has no code template (available: ${this.templateParts('step').join(', ')})`)
      return
    }
    if (!template) {
      this.bad(`${at}.config.operation`, `must be one of ${Object.keys(templates).join(', ')} (the operations of "${part.id}" that have a code template)`)
      return
    }
    const op = part.operations.find((o) => o.export === operation && o.method === undefined)
    if (!op) {
      this.bad(`${at}.config.operation`, `"${part.id}" has no operation "${operation}"`)
      return
    }
    for (const key of Object.keys(config)) if (key !== 'operation' && !(key in (template.config ?? {}))) this.bad(`${at}.config.${key}`, `unknown config key "${key}" (this step takes: operation, ${Object.keys((template.config ?? {})).join(', ')})`)

    let port: string | undefined
    let judgement: DesignJudgement | undefined
    for (const [key, kind] of Object.entries((template.config ?? {}))) {
      const v = config[key]
      if (typeof v !== 'string') { this.bad(`${at}.config.${key}`, `is required: the name of a ${kind === 'folder_port' ? 'folder port' : 'judgement'}`); continue }
      if (kind === 'folder_port') {
        if (!this.folderPort(v)) this.bad(`${at}.config.${key}`, `"${v}" is not a folder port`)
        else port = v
      } else {
        const j = this.d.judgements?.[v]
        if (!j) this.bad(`${at}.config.${key}`, `"${v}" is not in judgements`)
        else judgement = j
      }
    }
    this.requiredPorts(part, template.provides, `${at}.node_id`)
    const callsModel = part.modelCalls !== '0'
    if (callsModel && !this.d.model) this.bad(`${at}.node_id`, `"${part.id}" calls a model, and the design has no \`model\` with a spending cap`)

    // inputs
    const inputSchema = asObject(op.input)
    const props = asObject(inputSchema.properties)
    const mapped = n.input_map ?? {}
    for (const [key, ref] of Object.entries(mapped)) {
      if (!(key in props)) { this.bad(`${at}.input_map.${key}`, `"${part.id}" has no input "${key}" (inputs: ${Object.keys(props).join(', ')})`); continue }
      if ((template.supplied ?? []).includes(key)) this.bad(`${at}.input_map.${key}`, `"${key}" comes from the design (${judgement ? 'the judgement' : 'the port'}); do not wire it`)
      const stateKey = read(ref, `input_map.${key}`)
      if (!stateKey || !stateProps[stateKey]) continue
      if (!typesAgree(stateType(stateKey), asObject(props[key]).type)) this.bad(`${at}.input_map.${key}`, `"${stateKey}" is a ${JSON.stringify(stateType(stateKey))} but "${key}" takes a ${String(asObject(props[key]).type)}`)
      if (this.taintedKeys.get(stateKey) && callsModel) this.bad(`${at}.input_map.${key}`, `"${stateKey}" holds the paths a listing skipped. They are for the person, never for a model.`)
      if (part.id === 'parts.judge_batch' && key === 'items') {
        const origin = origins.get(stateKey)
        if (!origin) this.bad(`${at}.input_map.items`, `"${stateKey}" must be the documents listed by a parts.documents step: only documents reach a judgement wrapped`)
        else if (judgement && origin.port !== judgement.source.port) this.bad(`${at}.input_map.items`, `the documents come from the folder port "${origin.port}" but the judgement reads "${judgement.source.port}"`)
      }
    }
    for (const required of asArray(inputSchema.required)) {
      const key = String(required)
      if (!(key in mapped) && !(template.supplied ?? []).includes(key)) this.bad(`${at}.input_map`, `required input "${key}" of "${part.id}" is not wired`)
    }

    // outputs
    const outProps = asObject(asObject(op.output).properties)
    for (const [field, key] of Object.entries(n.output_map ?? {})) {
      if (Object.keys(outProps).length && !(field in outProps)) { this.bad(`${at}.output_map.${field}`, `"${part.id}" has no output "${field}" (outputs: ${Object.keys(outProps).join(', ')})`); continue }
      if (!stateProps[key]) { this.bad(`${at}.output_map.${field}`, `"${key}" is not in the flow's state_schema`); continue }
      if (!typesAgree(asObject(outProps[field]).type, stateType(key))) this.bad(`${at}.output_map.${field}`, `"${field}" is a ${String(asObject(outProps[field]).type)} but "${key}" is declared as ${JSON.stringify(stateType(key))}`)
      out.add(key)
      if (field === 'skipped') this.taintedKeys.set(key, true)
      if (part.id === 'parts.documents' && field === 'documents' && port) origins.set(key, { port })
    }
  }

  // -- exports -----------------------------------------------------------------

  private exportRules(): void {
    const targets = this.options.exportTo ?? []
    if (targets.length === 0) return
    if (Object.keys(this.d.app_steps ?? {}).length) this.bad('app_steps', 'exports refuse a hand-written step: an export is made from the design alone, and would lack it')
    const used: [string, string][] = []
    for (const [name, action] of Object.entries(this.d.actions)) {
      for (const [i, n] of (action.flow.nodes as unknown as LooseNode[]).entries()) if (n.type === 'registered_node' && n.node_id) used.push([n.node_id, `actions.${name}.flow.nodes[${i}].node_id`])
    }
    for (const [name, dec] of Object.entries(this.d.decisions ?? {})) used.push([dec.part.split('@')[0]!, `decisions.${name}.part`])
    for (const [id, at] of used) {
      const part = this.part(id)
      for (const target of targets) {
        const level = part?.support?.[target] ?? 'missing'
        if (part && level === 'missing') this.bad(at, `"${id}" is not supported in ${target} (support: missing): no test has run it in ${target} yet, so the design cannot be exported there`)
      }
    }
  }
}

/** JSON-schema types agree when they share a name; an integer is a number. An undeclared type agrees with anything. */
function typesAgree(a: unknown, b: unknown): boolean {
  const names = (t: unknown): string[] | undefined => {
    const list = Array.isArray(t) ? t : typeof t === 'string' ? [t] : undefined
    return list?.map((x) => (x === 'integer' ? 'number' : String(x)))
  }
  const left = names(a)
  const right = names(b)
  return !left || !right || left.some((x) => right.includes(x))
}

export type { DesignDecision }
