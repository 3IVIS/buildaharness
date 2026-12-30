/**
 * Checks an app design file (design-schema.ts) and reads its references against the part descriptions
 * (`packages/nodes/parts.json`, passed in as `PartCatalogue`: this package sits below the one that holds them).
 *
 * Every problem is an `{ path, message }` with the design path of the cause; nothing is repaired or dropped. The first
 * version accepts only what a generator can turn into straight-line code: actions that are one path, or an if/else, of
 * steps that are shared parts. Anything else is refused, never approximated.
 */
import { AppDesign } from './design-schema.js'
import type { AppDesign as AppDesignType, DesignChatDecision, DesignTurn, DesignDecision, DesignFolderPort, DesignMailboxPort, DesignJudgement, DesignMailDecision, DesignMoveDecision } from './design-schema.js'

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
  /** Where the part's code is imported from and what it exports. */
  implementation?: { import: string; exports: string[] }
}

/** One code template of a part (`PartCodegen` of @buildaharness/nodes). */
export interface CodegenEntry {
  template: string
  use: 'step' | 'decision' | 'wiring'
  operation: string
  config?: Record<string, 'folder_port' | 'judgement' | 'setting' | 'text' | 'list_field' | 'group_field'>
  /** The config keys that may be left out; every other key is required. */
  optional?: string[]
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
const MAIL_OPERATIONS = ['send', 'organise', 'junk_move', 'restore'] as const
const CHAT_OPERATIONS = ['write', 'shell', 'email', 'rename'] as const
const isChatOperation = (operation: string): boolean => (CHAT_OPERATIONS as readonly string[]).includes(operation)
const isMailOperation = (operation: string): boolean => (MAIL_OPERATIONS as readonly string[]).includes(operation)
/** The template for a decision's operation: a mail operation has its own (`decision.mail_<operation>`), every other uses the part's first. */
const decisionTemplate = (part: CataloguePart, operation = 'move'): CodegenEntry | undefined => {
  const all = (part.codegen ?? []).filter((c) => c.use === 'decision')
  return isMailOperation(operation) ? all.find((c) => c.template === `decision.mail_${operation}`) : all.find((c) => !c.template.startsWith('decision.mail_'))
}

const CONFIG_WHAT: Record<string, string> = {
  folder_port: 'the name of a folder port',
  judgement: 'the name of a judgement',
  setting: 'the name of a string setting',
  text: 'one line of text',
  list_field: 'the name of a list in the answer entry of the judgement',
  group_field: 'the name of a field to group by',
}
const REPORT_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}\.(md|txt)$/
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
const EXPORT_REFUSAL: Record<string, string> = {
  loops: 'a tool loop (parts.tool_loop, tool_control_plane) is not supported in any framework yet (support: missing)',
  memory: 'fact memory (parts.fact_memory) is not supported in any framework yet (support: missing)',
  plans: 'durable plans (parts.plans, plan_approval) are not supported in any framework yet (support: missing)',
  goals: 'the goal tree (parts.goal_tree) is not supported in any framework yet (support: missing)',
  turn: 'a turn (parts.turn_sequencer, intent_classifier, reply_audit) is not supported in any framework yet (support: missing)',
  commands: 'a command table, first run and consent gate (parts.command_table, first_run, provider_setup, consent_gate) are not supported in any framework yet (support: missing)',
  chat_app: 'the chat entry point is written over the generated turn, loop and memory',
  transcript: 'a searchable conversation (parts.transcript_index) is not supported in any framework yet (support: missing)',
  judges: 'a fixed question to a model (parts.judge) is not exported: the exports have no turn stage to call it from (support: missing)',
  claims: 'claims checked by a judge (parts.judge) are not exported: the exports have no turn stage to call it from (support: missing)',
  work_plan: 'a plan tree with a schedule (parts.work_tree, schedule) is not supported in any framework yet (support: missing)',
  scheduled_steps: 'scheduled jobs (parts.scheduled_runs, step_run) are not supported in any framework yet (support: missing)',
  changes: 'typed changes proposed by a model (parts.chat_mode, operation_batch) are not supported in any framework yet (support: missing)',
  ask_and_apply: 'an edit proposed by a model and applied on a yes (parts.ask_and_apply, anchored_proposals) is not supported in any framework yet (support: missing)',
  texts: 'a store of texts (parts.versioned_format, text_anchor, anchored_proposals, versions, keyed_queue) is not supported in any framework yet (support: missing)',
}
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
  /** invalid_union: the problems of each member (none for a discriminated union that matched no member). */
  errors?: ZodIssueLike[][]
  /** invalid_key: why the key of a record was refused. */
  issues?: ZodIssueLike[]
  /** The value refused (`reportInput`). */
  input?: unknown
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
  if (issue.code === 'invalid_union' && issue.errors?.length) {
    // The member that went furthest is the one the author meant. A member's paths start where the union is.
    const depth = (problems: ZodIssueLike[]) => Math.min(...problems.map((i) => i.path.length))
    const best = [...issue.errors].sort((a, b) => depth(b) - depth(a) || a.length - b.length)[0]!
    return best.flatMap((i) => readable({ ...i, path: [...issue.path, ...i.path] }))
  }
  // zod only says "Invalid key in record": the reason is in the key's own problems
  if (issue.code === 'invalid_key' && issue.issues?.length) return issue.issues.map((i) => ({ path, message: i.message }))
  if ((issue.code === 'invalid_type' || issue.code === 'invalid_value') && issue.input === undefined) return [{ path, message: 'is required' }]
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
  const parsed = AppDesign.safeParse(raw, { reportInput: true })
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

  private mailboxOf(name: string): DesignMailboxPort | undefined {
    const p = this.d.ports?.[name]
    return p?.kind === 'mailbox' ? p : undefined
  }

  run(): void {
    this.secrets()
    this.names()
    this.settings()
    this.config()
    this.features()
    this.tools()
    this.loops()
    this.memory()
    this.transcript()
    this.plans()
    this.goals()
    this.texts()
    this.harness()
    this.turns()
    this.commands()
    this.chatApp()
    this.judges()
    this.model()
    this.ports()
    this.records()
    this.judgements()
    this.decisions()
    this.appSteps()
    this.customActions()
    this.appModules()
    this.recordOps()
    this.claims()
    this.askAndApply()
    this.changes()
    this.workPlan()
    this.scheduledSteps()
    this.readTools()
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
      ['judges', Object.keys(this.d.judges ?? {})],
      ['decisions', Object.keys(this.d.decisions ?? {})],
      ['app_steps', Object.keys(this.d.app_steps ?? {})],
      ['custom_actions', Object.keys(this.d.custom_actions ?? {})],
      ['record_ops', Object.keys(this.d.record_ops ?? {})],
      ['loops', Object.keys(this.d.loops ?? {})],
      ['turn', Object.keys(this.d.turn ?? {})],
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
      if (this.d.features && name === 'features') this.bad(`actions.${name}`, '"features" is the command that lists and switches the design\'s features. Choose another name.')
      if (RESERVED_ACTIONS.includes(name)) this.bad(`actions.${name}`, `"${name}" is a command the app already has (${RESERVED_ACTIONS.join(', ')}). Choose another name.`)
    }
  }

  // -- tools ---------------------------------------------------------------------

  private tools(): void {
    for (const [name, tool] of Object.entries(this.d.tools ?? {})) {
      const at = `tools.${name}`
      if (tool.effect === 'outward' && !tool.stage) this.bad(at, 'is outward (it leaves the machine, destroys, writes files or runs code), so it needs `stage`: the decision that holds the call until a person approves it')
      if (tool.stage && (tool.stage.decision === undefined) === (tool.stage.app === undefined)) this.bad(`${at}.stage`, 'names `decision` or `app`, exactly one')
      if (tool.stage?.decision !== undefined && !this.d.decisions?.[tool.stage.decision]) this.bad(`${at}.stage.decision`, `"${tool.stage.decision}" is not one of the design's decisions`)
      if (tool.enabled_by && !this.d.features?.some((f) => f.id === tool.enabled_by)) this.bad(`${at}.enabled_by`, `"${tool.enabled_by}" is not one of the design's features`)
      if (tool.folder) this.folderTool(tool, at)
    }
  }

  /** A tool that lists or reads the files of a folder setting: read-only, and every name it needs must exist. */
  private folderTool(tool: NonNullable<AppDesignType['tools']>[string], at: string): void {
    const f = tool.folder!
    if (tool.use || tool.stage) this.bad(`${at}.folder`, 'is a tool the generator writes: it cannot also have `use` or `stage`')
    if (tool.effect !== 'read' || tool.harness_class !== 'read') this.bad(`${at}.folder`, 'lists or reads files: the tool must be `effect: "read"` and `harness_class: "read"`')
    const setting = this.d.settings[f.setting]
    if (!setting || setting.type !== 'string' || setting.secret) this.bad(`${at}.folder.setting`, `"${f.setting}" must be a string setting that is not a secret`)
    if (f.operation === 'list') {
      for (const k of ['name_input', 'missing', 'annotate'] as const) if (f[k] !== undefined) this.bad(`${at}.folder.${k}`, 'belongs to `read`, not `list`')
      return
    }
    if (f.skip !== undefined || f.empty !== undefined) this.bad(`${at}.folder`, '`skip` and `empty` belong to `list`, not `read`')
    const p = f.name_input ? tool.input?.properties?.[f.name_input] : undefined
    if (!f.name_input) this.bad(`${at}.folder.name_input`, '`read` needs `name_input`: the input that holds the file name')
    else if (!p || p.type !== 'string') this.bad(`${at}.folder.name_input`, `the tool's input needs a string property "${f.name_input}"`)
    else if (!tool.input?.required?.includes(f.name_input)) this.bad(`${at}.input.required`, `"${f.name_input}" must be required: the file is always named`)
    if (f.annotate) {
      const j = this.d.judges?.[f.annotate.judge]
      if (!j) this.bad(`${at}.folder.annotate.judge`, `"${f.annotate.judge}" is not one of the design's judges`)
      else {
        if (j.input !== 'text') this.bad(`${at}.folder.annotate.judge`, `"${f.annotate.judge}" must take \`input: "text"\`: it is asked about the text that was read`)
        if (j.verdict.field !== undefined) this.bad(`${at}.folder.annotate.judge`, `"${f.annotate.judge}" must have an empty \`verdict\` (the whole answer): the line is filled from its fields`)
        if (j.answer[f.annotate.when]?.type !== 'boolean') this.bad(`${at}.folder.annotate.when`, `"${f.annotate.when}" must be a boolean field of the answer of "${f.annotate.judge}"`)
        for (const m of f.annotate.line.matchAll(/\{(\w+)\}/g)) if (!(m[1]! in j.answer)) this.bad(`${at}.folder.annotate.line`, `{${m[1]}} is not a field of the answer of "${f.annotate.judge}"`)
      }
    }
  }

  // -- loops, memory, plans, goals, turn, commands -------------------------------------

  /** A reference to a feature: it must exist, and be a switch (or, with `kinds`, one of these kinds). */
  private featureRef(id: string | undefined, at: string, kinds: readonly string[] = ['switch']): void {
    if (id === undefined) return
    const f = this.d.features?.find((x) => x.id === id)
    if (!f) this.bad(at, `"${id}" is not a feature of the design`)
    else if (!kinds.includes(f.kind)) this.bad(at, `"${id}" is a ${f.kind}, not a ${kinds.join(' or ')}`)
  }

  /** A boolean-or-feature value: a string must name a switch. */
  private onOrFeature(value: boolean | string | undefined, at: string): void {
    if (typeof value === 'string') this.featureRef(value, at)
  }

  /** A section's `store`: a records store that survives a restart. */
  private persistedStore(name: string, at: string, what: string): void {
    const r = this.d.records?.[name]
    if (!r) this.bad(at, `"${name}" is not in records`)
    else if (!r.persist) this.bad(at, `${what} must survive a restart: records.${name} needs persist: true`)
  }

  /** The parts a section is written with must be described in the catalogue: otherwise nothing says what they are. */
  private partsFor(section: string, ids: readonly string[]): void {
    for (const id of ids) if (!this.part(id)) this.bad(section, `the part descriptions have no ${id}, which this section is written with, so this design cannot be generated`)
  }

  private loops(): void {
    const loops = this.d.loops
    if (!loops) return
    this.partsFor('loops', ['parts.tool_loop', 'parts.tool_control_plane', 'parts.tool_gate'])
    if (!this.d.tools) this.bad('loops', 'a loop calls the design\'s `tools`, and the design has none')
    for (const [name, loop] of Object.entries(loops)) {
      const at = `loops.${name}`
      const seen = new Set<string>()
      let outward = false
      let staged = false
      for (const [i, t] of loop.tools.entries()) {
        const tool = this.d.tools?.[t]
        if (seen.has(t)) this.bad(`${at}.tools[${i}]`, `"${t}" is listed twice`)
        seen.add(t)
        if (!tool) {
          if (this.d.tools) this.bad(`${at}.tools[${i}]`, `"${t}" is not one of the design's tools`)
          continue
        }
        if (tool.effect === 'outward') outward = true
        if (tool.stage) staged = true
      }
      if (outward && !loop.gate) this.bad(`${at}.gate`, 'the loop has an outward tool (it leaves the machine, destroys, writes files or runs code), so it needs `gate`: how each call is decided before it runs')
      if (staged && !loop.pause) this.bad(`${at}.pause`, 'a tool of this loop is held for approval, so the run must be kept while it waits: give `pause.records`')
      if (loop.pause) this.persistedStore(loop.pause.records, `${at}.pause.records`, 'a paused loop')
      this.onOrFeature(loop.gate?.control_state, `${at}.gate.control_state`)
    }
  }

  private memory(): void {
    const m = this.d.memory
    if (!m) return
    this.partsFor('memory', ['parts.fact_memory'])
    this.persistedStore(m.store, 'memory.store', 'memory')
    this.featureRef(m.write_mode_feature, 'memory.write_mode_feature', ['mode'])
    const mode = m.write_mode_feature ? this.d.features?.find((f) => f.id === m.write_mode_feature) : undefined
    if (mode?.choices) {
      const bad = mode.choices.filter((c) => !['auto', 'staged', 'user_only'].includes(c))
      if (bad.length) this.bad('memory.write_mode_feature', `the choices ${bad.map((c) => JSON.stringify(c)).join(', ')} are not write modes (auto, staged, user_only)`)
      if (typeof mode.default === 'string' && !['auto', 'staged', 'user_only'].includes(mode.default)) this.bad('memory.write_mode_feature', `the default ${JSON.stringify(mode.default)} is not a write mode`)
    }
    if (m.write_mode !== undefined && m.write_mode_feature !== undefined) this.bad('memory.write_mode', 'is given with write_mode_feature too: say the mode in one of them')
    this.featureRef(m.feature, 'memory.feature', ['switch'])
    this.onOrFeature(m.write_gate, 'memory.write_gate')
    this.onOrFeature(m.audit_log, 'memory.audit_log')
    // a layer that writes on its own is a choice a person makes: it ships off
    for (const key of ['digest', 'reviewer'] as const) {
      const layer = m[key]
      if (!layer) continue
      this.featureRef(layer.feature, `memory.${key}.feature`)
      const f = this.d.features?.find((x) => x.id === layer.feature)
      if (f && f.default === true && !layer.ships_on) this.bad(`memory.${key}.feature`, `"${layer.feature}" is on by default, but the ${key} writes memory without being asked: it must be off by default`)
      if (f && f.locked) this.bad(`memory.${key}.feature`, `"${layer.feature}" is locked: a person could never turn the ${key} on`)
    }
    if (m.digest?.usage_total && !m.digest.session_edge) this.bad('memory.digest.usage_total', 'needs `session_edge`: it adds up what the digest calls cost')
    if (m.digest?.flush && !m.digest.session_edge) this.bad('memory.digest.flush', 'needs `session_edge`: the flush folds its facts into the conversation\'s digest')
  }

  private transcript(): void {
    const t = this.d.transcript
    if (!t) return
    this.partsFor('transcript', ['parts.transcript_index'])
    this.persistedStore(t.store, 'transcript.store', 'the conversation')
    for (const [name, other] of [['memory', this.d.memory?.store], ['plans', this.d.plans?.store], ['goals', this.d.goals?.store], ['texts', this.d.texts?.store]] as const) {
      if (other === t.store) this.bad('transcript.store', `is also the store of ${name}: give each its own records store`)
    }
  }

  private harness(): void {
    const h = this.d.harness
    if (!h) return
    this.partsFor('harness', ['parts.harness_turn', 'parts.harness_options'])
    this.persistedStore(h.checkpoint.records, 'harness.checkpoint.records', 'the checkpoint of a harness run')
    if (Object.keys(h.layers).length === 0) this.bad('harness.layers', 'names no layer')
    const options = new Map<string, string>()
    for (const [name, layer] of Object.entries(h.layers)) {
      const at = `harness.layers.${name}`
      this.featureRef(layer.feature, `${at}.feature`)
      const other = options.get(`${layer.option}`)
      if (other) this.bad(`${at}.option`, `"${layer.option}" is already set by the layer "${other}"`)
      else options.set(layer.option, name)
      if (layer.shape !== 'hook' && layer.hook) this.bad(`${at}.hook`, `only a \`hook\` layer has a function the app supplies`)
      if (layer.shape !== 'hook' && !layer.feature) this.bad(`${at}.feature`, `a ${layer.shape} layer sets its option from a switch: name the \`feature\``)
    }
    for (const [tname, turn] of Object.entries(this.d.turn ?? {})) {
      if (!turn.stages.some((s) => s.use === 'harness')) continue
      if (!turn.stages.some((s) => s.use.startsWith('loop:') || s.use.startsWith('app:'))) this.bad(`turn.${tname}.stages`, 'the harness stage has no stage before it that makes the reply')
    }
  }

  private plans(): void {
    const p = this.d.plans
    if (!p) return
    this.partsFor('plans', ['parts.plans', 'parts.plan_approval'])
    this.persistedStore(p.store, 'plans.store', 'plans')
    this.featureRef(p.feature, 'plans.feature', ['switch', 'mode'])
    if (this.d.goals && p.store === this.d.goals.store) this.bad('plans.store', 'is also the store of goals: give each its own records store')
  }

  private goals(): void {
    const g = this.d.goals
    if (!g) return
    this.partsFor('goals', ['parts.goal_tree'])
    this.persistedStore(g.store, 'goals.store', 'goals')
    this.featureRef(g.feature, 'goals.feature')
  }

  private textSchema(s: NonNullable<NonNullable<AppDesign['texts']>['schema']>, versionField: string): void {
    const at = 'texts.schema'
    if (!s.records[s.meta]) this.bad(`${at}.meta`, `"${s.meta}" is not a record kind (${Object.keys(s.records).join(', ')})`)
    else if (!s.records[s.meta]!.fields[versionField]) this.bad(`${at}.records.${s.meta}.fields`, `does not have the version field "${versionField}"`)
    const check = (f: { type: string; values?: string[]; min?: number; max?: number; ref?: string; of?: unknown }, where: string): void => {
      if (f.type === 'enum' && !f.values) this.bad(where, 'an enum needs `values`')
      if (f.type === 'literal' && (!f.values || f.values.length !== 1)) this.bad(where, 'a literal needs exactly one value in `values`')
      if (f.type === 'object' && (f.ref === undefined || !s.records[f.ref])) this.bad(`${where}.ref`, `"${f.ref ?? ''}" is not a record kind (${Object.keys(s.records).join(', ')})`)
      if ((f.type === 'list' || f.type === 'map') && !f.of) this.bad(where, `a ${f.type} needs \`of\``)
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) this.bad(where, 'min is above max')
      if ((f.min !== undefined || f.max !== undefined) && f.type !== 'number' && f.type !== 'integer') this.bad(where, 'min and max are for a number or an integer')
    }
    for (const [name, kind] of Object.entries(s.records)) {
      for (const [field, f] of Object.entries(kind.fields)) {
        check(f, `${at}.records.${name}.fields.${field}`)
        if (f.of) check(f.of, `${at}.records.${name}.fields.${field}.of`)
      }
    }
  }

  private texts(): void {
    const t = this.d.texts
    if (!t) return
    this.partsFor('texts', ['parts.versioned_format', 'parts.text_anchor', 'parts.anchored_proposals', 'parts.versions', 'parts.keyed_queue', ...(t.sections ? ['parts.text_sections'] : []), ...(t.id_migrations ? ['parts.id_migration'] : []), ...(t.schema ? ['parts.record_fields'] : []), ...(t.follow ? ['parts.quoted_records'] : []), ...(t.snapshots.history_change ? ['parts.version_change'] : []), ...(t.snapshots.readiness.some((r) => typeof r.count === 'object' && 'claims' in r.count) ? ['parts.claim_check'] : [])])
    for (const [i, m] of (t.id_migrations ?? []).entries()) {
      const at = `texts.id_migrations[${i}]`
      if (!(m.list in t.format.initial) && !t.format.lists.includes(m.list)) this.bad(`${at}.list`, `"${m.list}" is not a list of the metadata (${t.format.lists.join(', ')})`)
      for (const [j, f] of (m.follow ?? []).entries()) if (!(f.list in t.format.initial) && !t.format.lists.includes(f.list)) this.bad(`${at}.follow[${j}].list`, `"${f.list}" is not a list of the metadata (${t.format.lists.join(', ')})`)
    }
    this.persistedStore(t.store, 'texts.store', 'texts')
    for (const [name, other] of [['memory', this.d.memory?.store], ['plans', this.d.plans?.store], ['goals', this.d.goals?.store]] as const) {
      if (other === t.store) this.bad('texts.store', `is also the store of ${name}: give each its own records store`)
    }
    const kinds = t.snapshots.kinds
    if (new Set(kinds).size !== kinds.length) this.bad('texts.snapshots.kinds', 'has a kind twice')
    t.snapshots.retention.forEach((r, i) => {
      if (!kinds.includes(r.kind)) this.bad(`texts.snapshots.retention[${i}].kind`, `"${r.kind}" is not one of the kinds (${kinds.join(', ')})`)
      if (r.label !== undefined && r.not_label !== undefined) this.bad(`texts.snapshots.retention[${i}]`, 'says label and not_label: a rule counts one or the other')
    })
    const last = kinds[kinds.length - 1]
    if (t.snapshots.retention.some((r) => r.kind === last && r.label === undefined && r.not_label === undefined)) this.bad('texts.snapshots.retention', `a rule counts every "${last}" snapshot, but that kind is kept for ever: leave it out`)
    const restore = this.d.features?.find((f) => f.id === t.snapshots.restore_feature)
    this.featureRef(t.snapshots.restore_feature, 'texts.snapshots.restore_feature')
    if (restore && restore.default === true) this.bad('texts.snapshots.restore_feature', `"${restore.id}" is on by default: restoring without a person's yes is what it replaces, so it must be off by default`)
    if (restore && restore.locked) this.bad('texts.snapshots.restore_feature', `"${restore.id}" is locked: a person could never turn it on`)
    const owner = new Map<string, string>()
    for (const [key, group] of Object.entries(t.feature_keys)) {
      group.features.forEach((id, i) => {
        this.featureRef(id, `texts.feature_keys.${key}.features[${i}]`, ['switch', 'mode', 'budget'])
        const first = owner.get(id)
        if (first !== undefined) this.bad(`texts.feature_keys.${key}.features[${i}]`, `"${id}" is already kept under "${first}"`)
        else owner.set(id, key)
      })
    }
    if (restore && !owner.has(restore.id)) this.bad('texts.feature_keys', `"${restore.id}" (the restore feature) is not kept under any key: add it to one`)
    const calls = ['create', 'updateText', 'propose', 'accept', 'reject', 'editSuggestion', 'addComment', 'setCommentState', 'saveVersion', 'publish', 'renameVersion', 'restore', 'get', 'list', 'history', 'getVersion', 'stageRestore', 'permissions']
    t.queue.read_only.forEach((m, i) => {
      if (!calls.includes(m)) this.bad(`texts.queue.read_only[${i}]`, `"${m}" is not a call of a store of texts (${calls.join(', ')})`)
    })
    for (const path of Object.keys(t.keys)) {
      if (!/^(meta|snapshot)(\.[A-Za-z]+(\[\])?)*$/.test(path)) this.bad(`texts.keys.${path}`, 'must be a path such as `meta`, `meta.comments[]` or `meta.comments[].span`')
    }
    for (const need of ['meta', 'snapshot']) if (!t.keys[need]) this.bad('texts.keys', `needs the order of "${need}"`)
    if (t.keys.meta && !t.keys.meta.includes(t.format.field)) this.bad('texts.keys.meta', `does not list the version field "${t.format.field}"`)
    if (t.schema) this.textSchema(t.schema, t.format.field)
    if (t.sections && !t.keys['meta.sections[]']) this.bad('texts.keys', 'sections come from headings, so the order of "meta.sections[]" is needed')
    for (const key of ['meta.comments[]', 'meta.suggestions[]']) if (!t.keys[key]) this.bad('texts.keys', `needs the order of "${key}"`)
    const needLists = (at: string, names: string[]): void => {
      for (const n of names) if (!t.format.lists.includes(n)) this.bad(at, `needs the list "${n}" in format.lists`)
    }
    if (t.follow) {
      const known = (n: string): boolean => t.format.lists.includes(n) || n in t.format.initial || n in (t.format.defaults ?? {})
      if (t.follow.claims && !known(t.follow.claims.list)) this.bad('texts.follow.claims.list', `"${t.follow.claims.list}" is not a field of the metadata (format.lists, initial or defaults)`)
      if (t.follow.links && !known(t.follow.links.list)) this.bad('texts.follow.links.list', `"${t.follow.links.list}" is not a field of the metadata (format.lists, initial or defaults)`)
      if (t.follow.claims && !t.follow.links) this.bad('texts.follow.links', 'a record that goes with its sentence takes its links with it, so the list of links is needed')
      if (t.follow.links && !t.sections) this.bad('texts.follow.links', 'proposed links between sections follow the sections, so `texts.sections` is needed')
    }
    if (t.passages && !t.format.lists.includes(t.passages.list) && !(t.passages.list in t.format.initial)) this.bad('texts.passages.list', `"${t.passages.list}" is not a list of the metadata (${t.format.lists.join(', ')})`)
    const used = t.suggestions.marks_used
    if (used) {
      const known = (n: string): boolean => t.format.lists.includes(n) || n in t.format.initial || n in (t.format.defaults ?? {})
      if (!known(used.list)) this.bad('texts.suggestions.marks_used.list', `"${used.list}" is not a field of the metadata (format.lists, initial or defaults)`)
      if (used.section_field && !t.sections) this.bad('texts.suggestions.marks_used.section_field', 'names the section of the suggestion, so `texts.sections` is needed')
    }
    t.snapshots.readiness.forEach((r, i) => {
      if (typeof r.count === 'object' && 'claims' in r.count) needLists(`texts.snapshots.readiness[${i}]`, ['claims', 'sources'])
    })
    if (t.snapshots.history_change) {
      needLists('texts.snapshots.history_change', ['sections', 'claims', 'sources'])
      if (!t.sections) this.bad('texts.snapshots.history_change', 'reads the sections of each version, so `texts.sections` is needed')
    }
    for (const r of t.snapshots.readiness) if (!(t.keys['snapshot.readiness'] ?? []).includes(r.key)) this.bad('texts.keys.snapshot.readiness', `does not list "${r.key}", which the readiness counts`)
  }

  private turns(): void {
    const turns = this.d.turn
    if (!turns) return
    this.partsFor('turn', ['parts.turn_sequencer'])
    for (const [name, turn] of Object.entries(turns)) {
      const at = `turn.${name}`
      if (turn.classifier) this.partsFor(`${at}.classifier`, ['parts.intent_classifier'])
      if (turn.audit) this.partsFor(`${at}.audit`, ['parts.reply_audit'])
      this.featureRef(turn.audit?.feature, `${at}.audit.feature`)
      const ids = new Set<string>()
      let uses = 0
      for (const [i, stage] of turn.stages.entries()) {
        const here = `${at}.stages[${i}]`
        if (ids.has(stage.id)) this.bad(`${here}.id`, `"${stage.id}" is a stage of this turn already`)
        ids.add(stage.id)
        if (stage.id === 'respond') this.bad(`${here}.id`, '"respond" is the stage every turn ends with; it is added for you')
        const use = stage.use
        const builtin: Record<string, string[]> = { classify: [], gate: ['needs_approval'], memory: [], plans: ['needs_plan_approval'], goals: [], audit: [], harness: [], grounding: [] }
        let pauses: string[] | undefined
        if (use in builtin) {
          pauses = builtin[use]
          if (use === 'classify' && !turn.classifier) this.bad(`${here}.use`, '"classify" needs the turn\'s `classifier`')
          if (use === 'gate' && !turn.classifier) this.bad(`${here}.use`, '"gate" needs the turn\'s `classifier`: it decides on the risk the classifier gave')
          if (use === 'gate' && !turns[name]!.stages.slice(0, i).some((s) => s.use === 'classify')) this.bad(`${here}.use`, '"gate" must come after the "classify" stage')
          if (use === 'audit' && !turn.audit) this.bad(`${here}.use`, '"audit" needs the turn\'s `audit`')
          if (use === 'memory' && !this.d.memory) this.bad(`${here}.use`, '"memory" needs the design\'s `memory` section')
          if (use === 'plans' && !this.d.plans) this.bad(`${here}.use`, '"plans" needs the design\'s `plans` section')
          if (use === 'goals' && !this.d.goals) this.bad(`${here}.use`, '"goals" needs the design\'s `goals` section')
          if (use === 'harness' && !this.d.harness) this.bad(`${here}.use`, '"harness" needs the design\'s `harness` section')
          if (use === 'grounding' && !turn.grounding) this.bad(`${here}.use`, '"grounding" needs the turn\'s `grounding`')
          if (use === 'grounding' && !turns[name]!.stages.slice(0, i).some((s) => s.use.startsWith('loop:'))) this.bad(`${here}.use`, '"grounding" must come after the loop stage whose reply it checks')
        } else if (use.startsWith('loop:')) {
          const loop = use.slice('loop:'.length)
          if (!this.d.loops?.[loop]) this.bad(`${here}.use`, `"${loop}" is not one of the design's loops`)
          pauses = ['needs_approval', 'escalated']
        } else if (use.startsWith('app:')) {
          if (!/^[a-z][a-zA-Z0-9_]*$/.test(use.slice('app:'.length))) this.bad(`${here}.use`, `"${use}" must be app: and a name that starts with a lower-case letter`)
          pauses = undefined // the app's own function may end the turn with any status
        } else {
          this.bad(`${here}.use`, `"${use}" is not a stage: use classify, gate, loop:<name>, memory, plans, goals, harness, grounding, audit or app:<name>`)
          continue
        }
        uses++
        for (const [j, status] of (stage.pauses ?? []).entries()) {
          if (pauses && !pauses.includes(status)) this.bad(`${here}.pauses[${j}]`, `"${use}" ${pauses.length ? `can end the turn only with ${pauses.map((x) => `"${x}"`).join(' or ')}` : 'never ends the turn'}`)
        }
      }
      if (uses === 0) this.bad(`${at}.stages`, 'has no usable stage')
      const reply = turn.stages.some((s) => s.use.startsWith('loop:') || s.use.startsWith('app:'))
      if (!reply) this.bad(`${at}.stages`, 'has no stage that produces a reply: add a `loop:<name>` stage or an `app:<name>` stage')
      const order = turn.stages.map((s) => s.use)
      const audit = order.indexOf('audit')
      const producing = order.findIndex((u) => u.startsWith('loop:') || u.startsWith('app:'))
      if (audit >= 0 && producing >= 0 && audit < producing) this.bad(`${at}.stages`, 'the audit comes before the stage that makes the reply: there would be nothing to check')
      if (turn.classifier && new Set(turn.classifier.intents).size !== turn.classifier.intents.length) this.bad(`${at}.classifier.intents`, 'has an intent twice')
      if (turn.classifier?.facts && !this.d.memory) this.bad(`${at}.classifier.facts`, 'the classifier answers facts for the memory to keep, and the design has no `memory` section')
      if (turn.classifier?.facts && !order.includes('memory')) this.bad(`${at}.classifier.facts`, 'has no "memory" stage to keep them: add one after "classify"')
      this.turnOptions(at, turn, order)
    }
  }

  /** The classifier's declared judgements and notes, the gate options, the system blocks and the guard of one turn. */
  private turnOptions(at: string, turn: DesignTurn, order: string[]): void {
    const c = turn.classifier
    if (c?.fact_keys && !c.facts) this.bad(`${at}.classifier.fact_keys`, 'the keys belong to the facts: set `facts` too')
    if (c?.fact_evidence && !c.facts) this.bad(`${at}.classifier.fact_evidence`, 'the evidence belongs to the facts: set `facts` too')
    if (turn.grounding) this.partsFor(`${at}.grounding`, ['parts.reply_grounding'])
    if (turn.grounding && !order.includes('grounding')) this.bad(`${at}.grounding`, 'has no "grounding" stage that runs it: add one after the loop')
    this.featureRef(turn.grounding?.feature, `${at}.grounding.feature`)
    if (turn.steering) {
      this.partsFor(`${at}.steering`, ['parts.goal_tree'])
      if (!this.d.goals) this.bad(`${at}.steering`, 'steering keeps the goals of the person: the design has no `goals` section')
      if (!order.some((u) => u.startsWith('loop:'))) this.bad(`${at}.steering`, 'a message sent mid-turn is taken in by a loop: the turn has no `loop:<name>` stage')
      if (turn.steering.goal_identity && !order.includes('goals')) this.bad(`${at}.steering.goal_identity`, 'has no "goals" stage to find the goal: add one before the loop')
    }
    const reserved = new Set(['intent', 'riskLevel', 'riskReason', 'requiresApproval', 'statesDurableFacts'])
    const sources = new Set<string>()
    for (const [i, n] of (c?.context ?? []).entries()) {
      if (sources.has(n.source)) this.bad(`${at}.classifier.context[${i}].source`, `"${n.source}" is a note of this classifier already`)
      sources.add(n.source)
      if (n.source !== 'plan' && (n.active !== undefined || n.inactive !== undefined)) this.bad(`${at}.classifier.context[${i}]`, '`active` and `inactive` belong to a `plan` note')
      if (n.source === 'plan' && (n.lead !== undefined || n.tail !== undefined)) this.bad(`${at}.classifier.context[${i}]`, '`lead` and `tail` belong to a list note, not to `plan`')
    }
    const seen = new Map<string, { kind: string }>()
    for (const [i, j] of (c?.judgements ?? []).entries()) {
      const here = `${at}.classifier.judgements[${i}]`
      if (reserved.has(j.id)) this.bad(`${here}.id`, `"${j.id}" is a field the classifier always answers`)
      if (seen.has(j.id)) this.bad(`${here}.id`, `"${j.id}" is a judgement of this classifier already`)
      if ((j.kind === 'choice' || j.kind === 'name') && !j.choices?.length) this.bad(`${here}.choices`, `a ${j.kind} needs its \`choices\``)
      if (j.kind !== 'choice' && j.kind !== 'name' && j.choices) this.bad(`${here}.choices`, 'only a choice or a name has choices')
      if (j.kind !== 'indices' && j.of !== undefined) this.bad(`${here}.of`, 'only an `indices` judgement points into a list')
      if (j.kind === 'indices') {
        const target = j.of === undefined ? undefined : seen.get(j.of)
        if (j.of === undefined) this.bad(`${here}.of`, 'an `indices` judgement needs `of`: the list its numbers point into')
        else if (!(target?.kind === 'strings' || sources.has(j.of))) this.bad(`${here}.of`, `"${j.of}" is not a \`strings\` judgement declared before this one, or a note of the classifier's \`context\``)
        else if (sources.has(j.of) && j.of === 'plan') this.bad(`${here}.of`, 'the plan note has no list')
      }
      if (j.kind === 'records' && !j.fields?.length) this.bad(`${here}.fields`, 'a `records` judgement needs its `fields`')
      if (j.kind !== 'records' && j.fields) this.bad(`${here}.fields`, 'only a `records` judgement has fields')
      if (j.lenient && !j.required) this.bad(`${here}.lenient`, '`lenient` softens a `required` field: the judgement is not required')
      if (j.lenient && j.kind !== 'records' && j.kind !== 'flag') this.bad(`${here}.lenient`, 'only a `records` or a `flag` judgement can be lenient')
      const fieldIds = new Set<string>()
      for (const [k, f] of (j.fields ?? []).entries()) {
        if (fieldIds.has(f.id)) this.bad(`${here}.fields[${k}].id`, `"${f.id}" is a field of this entry already`)
        fieldIds.add(f.id)
        if (f.type === 'choice' && !f.choices?.length) this.bad(`${here}.fields[${k}].choices`, 'a choice needs its `choices`')
        if (f.type !== 'choice' && f.choices) this.bad(`${here}.fields[${k}].choices`, 'only a choice has choices')
        if (f.nonempty && f.type !== 'string') this.bad(`${here}.fields[${k}].nonempty`, 'only a string can be non-empty')
      }
      if (j.kind !== 'strings' && j.limit !== undefined) this.bad(`${here}.limit`, 'only a `strings` judgement has a limit')
      for (const key of ['flag', 'unless'] as const) {
        const ref = j.when?.[key]
        if (ref !== undefined && !seen.has(ref)) this.bad(`${here}.when.${key}`, `"${ref}" is not a judgement declared before this one`)
        if (key === 'flag' && ref !== undefined && seen.has(ref) && seen.get(ref)!.kind !== 'flag') this.bad(`${here}.when.flag`, `"${ref}" is not a flag`)
      }
      if (j.fallback !== undefined && j.kind !== 'flag' && j.kind !== 'choice') this.bad(`${here}.fallback`, 'only a flag or a choice has a fallback')
      if (j.kind === 'flag' && typeof j.fallback === 'string') this.bad(`${here}.fallback`, 'a flag\'s fallback is true or false')
      if (j.kind === 'choice' && typeof j.fallback === 'boolean') this.bad(`${here}.fallback`, 'a choice\'s fallback is a text (the value a failed classification carries)')
      seen.set(j.id, { kind: j.kind })
    }
    const k0 = c?.constraints
    if (k0) {
      const kind = (id: string | undefined): string | undefined => (id === undefined ? undefined : seen.get(id)?.kind)
      if (kind(k0.stated) !== 'strings') this.bad(`${at}.classifier.constraints.stated`, `"${k0.stated}" is not a \`strings\` judgement of the classifier`)
      if (k0.lasting !== undefined && kind(k0.lasting) !== 'indices') this.bad(`${at}.classifier.constraints.lasting`, `"${k0.lasting}" is not an \`indices\` judgement of the classifier`)
      if (k0.lifted !== undefined && kind(k0.lifted) !== 'indices') this.bad(`${at}.classifier.constraints.lifted`, `"${k0.lifted}" is not an \`indices\` judgement of the classifier`)
      if (!order.includes('memory')) this.bad(`${at}.classifier.constraints`, 'has no "memory" stage to keep them: add one after "classify"')
    }
    const g = turn.gate
    if (g) {
      if (!order.includes('gate')) this.bad(`${at}.gate`, 'has no "gate" stage to apply it')
      if (g.bulk_reminders !== undefined && seen.get(g.bulk_reminders)?.kind !== 'flag') this.bad(`${at}.gate.bulk_reminders`, `"${g.bulk_reminders}" is not a flag among the classifier's judgements`)
      this.featureRef(g.ambiguity?.feature, `${at}.gate.ambiguity.feature`)
      this.onOrFeature(g.skip_permissions, `${at}.gate.skip_permissions`)
    }
    if (turn.system_blocks) {
      const ids = new Set<string>()
      const uses = new Set<string>()
      if (!order.includes('memory')) this.bad(`${at}.system_blocks`, 'has no "memory" stage to build them: add one')
      for (const [i, b] of turn.system_blocks.entries()) {
        const here = `${at}.system_blocks[${i}]`
        if (ids.has(b.id)) this.bad(`${here}.id`, `"${b.id}" is a block of this turn already`)
        ids.add(b.id)
        if (b.use !== 'reminders' && uses.has(b.use)) this.bad(`${here}.use`, `"${b.use}" is a block of this turn already`)
        uses.add(b.use)
        if (b.use === 'facts' && !this.d.memory) this.bad(`${here}.use`, '"facts" needs the design\'s `memory` section')
        if (b.use === 'memory_state' && b.on === undefined) this.bad(`${here}.on`, 'a memory_state block needs its `on` text')
        if (b.use !== 'memory_state' && (b.on !== undefined || b.off !== undefined)) this.bad(`${here}`, '`on` and `off` belong to a memory_state block')
        if (b.use !== 'reminders' && b.limit !== undefined) this.bad(`${here}.limit`, 'only a reminders block has a limit')
        if (b.use !== 'reminders' && b.use !== 'standing' && (b.lead !== undefined || b.tail !== undefined)) this.bad(`${here}`, '`lead` and `tail` belong to a reminders or standing block')
        if ((b.use === 'reminders' || b.use === 'standing') && b.lead === undefined) this.bad(`${here}.lead`, `a ${b.use} block needs its \`lead\``)
      }
    }
    const k = turn.guard
    if (k) {
      if (k.retry && !turn.audit) this.bad(`${at}.guard.retry`, 'the retry corrects a reply the audit flagged, and the turn has no `audit`')
      if (k.retry?.initial !== undefined && k.retry.initial > k.retry.max) this.bad(`${at}.guard.retry.initial`, 'is more than `max`')
      this.featureRef(k.next_steps, `${at}.guard.next_steps`)
      this.featureRef(k.history?.semantic, `${at}.guard.history.semantic`)
      if (k.history?.summarizer && !k.history.semantic) this.bad(`${at}.guard.history.summarizer`, 'needs `semantic`: the switch that turns the summary on')
      if (k.history?.summarizer && !turn.classifier && !turn.audit) this.bad(`${at}.guard.history.summarizer`, 'needs a model: the turn has no `classifier` or `audit` to give it one')
      if (k.history?.flush && !this.d.memory?.digest?.flush) this.bad(`${at}.guard.history.flush`, 'needs the memory\'s `digest` with `flush`: that is what writes the flush')
      if (k.review && !this.d.memory?.reviewer?.staging) this.bad(`${at}.guard.review`, 'needs the memory\'s `reviewer` with `staging`: that is what the turn counts toward')
      if (k.history?.keep_recent !== undefined && k.history.max_messages !== undefined && k.history.keep_recent >= k.history.max_messages) this.bad(`${at}.guard.history.keep_recent`, 'must be fewer than `max_messages`: a fold that keeps as many as it folds at is never short')
    }
    if (turn.audit?.rich_inputs && !turn.audit) this.bad(`${at}.audit.rich_inputs`, 'needs the audit')
  }

  private commands(): void {
    const c = this.d.commands
    if (!c) return
    this.partsFor('commands', ['parts.command_table', ...(c.first_run ? ['parts.first_run', 'parts.provider_setup'] : []), ...(c.consent ? ['parts.consent_gate'] : [])])
    const surfaces = new Set(c.surfaces)
    if (surfaces.size !== c.surfaces.length) this.bad('commands.surfaces', 'names a surface twice')
    const keys = new Map<string, string>()
    const names = new Set<string>()
    const handlers = new Map<string, string>()
    c.table.forEach((row, i) => {
      const at = `commands.table[${i}]`
      if (names.has(row.name)) this.bad(`${at}.name`, `"${row.name}" is in the table already`)
      names.add(row.name)
      if (row.surfaces !== 'both') {
        const m = /^([a-z][a-z0-9]*)-only$/.exec(row.surfaces)
        if (!m || !surfaces.has(m[1]!)) this.bad(`${at}.surfaces`, `${JSON.stringify(row.surfaces)} is not "both" or "<surface>-only" for one of the surfaces (${c.surfaces.join(', ')})`)
        else if (!row.reason) this.bad(`${at}.reason`, `${row.name} is only on ${m[1]}: say why the other surface does not have it`)
      } else if (row.reason) this.bad(`${at}.reason`, 'a command on both surfaces needs no reason')
      if (row.handler) {
        const first = handlers.get(row.handler)
        if (first) this.bad(`${at}.handler`, `"${row.handler}" is the handler of ${first} already: one handler runs one command`)
        else handlers.set(row.handler, row.name)
      }
      const key = row.name.split(' ')[0]!
      for (const alias of row.aliases ?? []) {
        const other = keys.get(alias)
        if (other) this.bad(`${at}.aliases`, `"${alias}" is already the key of ${other}`)
        keys.set(alias, row.name)
      }
      if (row.name.split(' ').length === 1) {
        const other = keys.get(key)
        if (other && other !== row.name) this.bad(`${at}.name`, `"${key}" is already the alias of ${other}`)
        keys.set(key, row.name)
      }
    })
    const bare = new Set(c.table.map((r) => r.name.split(' ')[0]!))
    c.table.forEach((row, i) => {
      for (const alias of row.aliases ?? []) if (bare.has(alias)) this.bad(`commands.table[${i}].aliases`, `"${alias}" is another command's key`)
    })
    if (c.first_run && !c.providers) this.bad('commands.first_run', 'a first run offers providers: give `commands.providers`')
    const ids = new Set<string>()
    for (const [i, p] of (c.providers ?? []).entries()) {
      if (ids.has(p.id)) this.bad(`commands.providers[${i}].id`, `"${p.id}" is a provider already`)
      ids.add(p.id)
    }
    if (c.first_run) {
      for (const key of ['backend_setting', 'key_setting'] as const) {
        const s = this.d.settings[c.first_run[key]]
        if (!s) this.bad(`commands.first_run.${key}`, `"${c.first_run[key]}" is not one of the design's settings`)
        else if (key === 'key_setting' && !s.secret) this.bad(`commands.first_run.${key}`, `"${c.first_run[key]}" holds a key, so it must be a setting with \`secret: true\``)
      }
    }
  }

  // -- features ------------------------------------------------------------------

  private features(): void {
    const features = this.d.features
    const settingEnvs = new Map(Object.entries(this.d.settings).filter(([, s]) => s.env).map(([name, s]) => [s.env!, `settings.${name}.env`]))
    for (const [name, action] of [...Object.entries(this.d.actions), ...Object.entries(this.d.custom_actions ?? {})]) {
      const at = `${this.d.actions[name] === action ? 'actions' : 'custom_actions'}.${name}.needs_features`
      for (const [i, id] of (action.needs_features ?? []).entries()) {
        if (!features) {
          this.bad(at, 'the design has no `features`, so there is nothing for the action to need')
          break
        }
        const f = features.find((x) => x.id === id)
        if (!f) this.bad(`${at}[${i}]`, `"${id}" is not a feature of the design`)
        else if (f.kind !== 'switch') this.bad(`${at}[${i}]`, `"${id}" is a ${f.kind}, not a switch: only a switch is on or off`)
      }
    }
    if (!features) return
    const wiring = this.catalogue.parts.find((p) => p.codegen?.some((c) => c.use === 'wiring' && c.template === 'wiring.features'))
    if (!wiring) this.bad('features', 'the part descriptions have no part (parts.features) that says how features are written into an app, so this design cannot be generated')
    const prefix = `${this.d.identity.envPrefix}_`
    const byId = new Map<string, number>()
    const envs = new Map<string, string>(settingEnvs)
    features.forEach((f, i) => {
      const at = `features[${i}]`
      if (byId.has(f.id)) this.bad(`${at}.id`, `"${f.id}" is already the id of features[${byId.get(f.id)}]`)
      else byId.set(f.id, i)
      const only = (field: 'choices' | 'min' | 'max' | 'integer' | 'min_exclusive' | 'no_max', kind: string): void => {
        if (f[field] !== undefined && f.kind !== kind) this.bad(`${at}.${field}`, `only a ${kind} has ${field}`)
      }
      only('choices', 'mode')
      only('min', 'budget')
      only('max', 'budget')
      only('integer', 'budget')
      only('min_exclusive', 'budget')
      only('no_max', 'budget')
      if (f.kind === 'switch') {
        if (f.default !== undefined && typeof f.default !== 'boolean') this.bad(`${at}.default`, 'a switch default is true or false')
      } else if (f.kind === 'mode') {
        if (!f.choices) this.bad(`${at}.choices`, 'a mode needs its choices')
        if (f.default === undefined) this.bad(`${at}.default`, 'a mode needs a default, one of its choices')
        else if (typeof f.default !== 'string' || (f.choices && !f.choices.includes(f.default))) this.bad(`${at}.default`, `${JSON.stringify(f.default)} is not one of the choices${f.choices ? ` (${f.choices.join(', ')})` : ''}`)
        if (f.choices && new Set(f.choices).size !== f.choices.length) this.bad(`${at}.choices`, 'has a choice twice')
      } else {
        const open = f.no_max === true
        if (open && f.max !== undefined) this.bad(`${at}.max`, 'is given, but `no_max` says there is no upper limit')
        if (f.min === undefined || (f.max === undefined && !open)) this.bad(`${at}.${f.min === undefined ? 'min' : 'max'}`, 'a budget needs min and max')
        else if (f.max !== undefined && (f.min_exclusive ? f.min >= f.max : f.min > f.max)) this.bad(`${at}.min`, `${f.min} is ${f.min_exclusive ? 'not below' : 'above'} max (${f.max})`)
        if (f.default === undefined) this.bad(`${at}.default`, 'a budget needs a default number')
        else if (typeof f.default !== 'number' || (f.min !== undefined && f.default < f.min) || (f.max !== undefined && f.default > f.max)) this.bad(`${at}.default`, `${JSON.stringify(f.default)} is not a number between min and max`)
        else if (f.integer && !Number.isInteger(f.default)) this.bad(`${at}.default`, `${f.default} is not a whole number`)
      }
      if (f.locked) {
        if (f.default === undefined) this.bad(`${at}.default`, 'a locked feature must say its default: it always has that value')
        if (f.env) this.bad(`${at}.env`, 'a locked feature cannot be pinned: nothing can change it')
      }
      if (f.env_exact && !f.env) this.bad(`${at}.env_exact`, 'says the variable is an existing one, but the feature has no `env`')
      if (f.follows !== undefined) {
        const lead = features.find((x) => x.id === f.follows)
        if (f.follows === f.id) this.bad(`${at}.follows`, `"${f.id}" cannot follow itself`)
        else if (!lead) this.bad(`${at}.follows`, `"${f.follows}" is not a feature of the design`)
        else if (lead.kind !== 'switch') this.bad(`${at}.follows`, `"${f.follows}" is a ${lead.kind}: only a switch can be followed`)
        else if (lead.follows !== undefined) this.bad(`${at}.follows`, `"${f.follows}" follows another feature itself: follow that one`)
        if (f.kind !== 'switch') this.bad(`${at}.follows`, 'only a switch can follow another switch')
        for (const field of ['default', 'env', 'requires', 'locked', 'requires_policy'] as const) if (f[field] !== undefined) this.bad(`${at}.${field}`, `a feature that follows another has no ${field} of its own`)
      }
      if (f.requires_policy && !f.requires?.length) this.bad(`${at}.requires_policy`, 'says what an off requirement does, but the feature requires nothing')
      if (f.env) {
        if (!f.env_exact && !f.env.startsWith(prefix)) this.bad(`${at}.env`, `must start with ${prefix}, the identity's envPrefix (or set \`env_exact\` when it is a variable the app already reads)`)
        const other = envs.get(f.env)
        if (other) this.bad(`${at}.env`, `${f.env} is already the variable of ${other}`)
        else envs.set(f.env, `${at}.env`)
      } else if (f.who === 'operator' && !f.locked) this.bad(`${at}.env`, 'an operator feature needs the environment variable that sets it: otherwise nobody can change it')
    })
    // requires: the features exist, are switches, and do not go round in a circle
    const edges = new Map<string, string[]>()
    features.forEach((f, i) => {
      const ok: string[] = []
      for (const [j, id] of (f.requires ?? []).entries()) {
        const at = `features[${i}].requires[${j}]`
        const target = features.find((x) => x.id === id)
        if (id === f.id) this.bad(at, `"${id}" is the feature itself`)
        else if (!target) this.bad(at, `"${id}" is not a feature of the design`)
        else if (target.kind !== 'switch') this.bad(at, `"${id}" is a ${target.kind}: only a switch can be required (it is on or off)`)
        else ok.push(id)
      }
      edges.set(f.id, ok)
    })
    const state = new Map<string, 1 | 2>()
    const reported = new Set<string>()
    const walk = (id: string, trail: string[]): void => {
      if (state.get(id) === 2) return
      if (state.get(id) === 1) {
        const ring = trail.slice(trail.indexOf(id))
        const first = ring.map((x) => byId.get(x)!).sort((a, b) => a - b)[0]!
        if (!reported.has(String(first))) {
          reported.add(String(first))
          this.bad(`features[${byId.get(id)}].requires`, `go round in a circle: ${[...ring, id].join(' -> ')}`)
        }
        return
      }
      state.set(id, 1)
      for (const next of edges.get(id) ?? []) walk(next, [...trail, id])
      state.set(id, 2)
    }
    for (const f of features) walk(f.id, [])
    // a default that is on must not need what is off by default
    features.forEach((f, i) => {
      if (f.kind !== 'switch' || f.default !== true) return
      for (const id of edges.get(f.id) ?? []) {
        const need = features.find((x) => x.id === id)!
        if (need.default !== true && f.requires_policy !== 'warn') this.bad(`features[${i}].default`, `is on, but it requires "${id}", which is off by default`)
      }
    })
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
        const want = { string: 'string', enum: 'string', number: 'number', positive: 'number', boolean: 'boolean', list: 'array', json: 'nothing (a json setting has no default)' }[s.type]
        const got = Array.isArray(s.default) ? 'array' : typeof s.default
        if (got !== want) this.bad(`${at}.default`, `a ${s.type} setting needs a default that is a ${want}, not a ${got}`)
        else if (s.type === 'positive' && !((s.default as number) > 0)) this.bad(`${at}.default`, 'a positive setting needs a default above zero')
      }
      if (s.secret && s.default !== undefined && s.default !== '') this.bad(`${at}.default`, 'a secret setting has no default (an empty one is allowed: it says "not set"): a value in the design would be published with it')
      if (s.secret && s.type !== 'string') this.bad(`${at}.type`, 'a secret setting is a string')
      if (s.env && !s.env_exact && !s.env.startsWith(prefix)) this.bad(`${at}.env`, `must start with ${prefix}, the identity's envPrefix (or set \`env_exact\` when it is a variable the app already reads)`)
      for (const field of ['env_exact', 'build_env', 'build_env_display_only', 'read_only', 'choices_error', 'hooks'] as const) {
        if (s[field] !== undefined && !this.d.config) this.bad(`${at}.${field}`, 'needs the design\'s `config` section: it is part of the typed settings table')
      }
      if (s.env_exact && !s.env) this.bad(`${at}.env_exact`, 'says the variable is an existing one, but the setting has no `env`')
      if (s.build_env_display_only && !s.build_env) this.bad(`${at}.build_env_display_only`, 'says what `build_env` is, but the setting has no `build_env`')
      if (s.choices_error && s.type !== 'enum') this.bad(`${at}.choices_error`, 'only an enum setting has choices')
      if (s.type === 'json' && (s.choices || s.integer)) this.bad(`${at}.type`, 'a json setting has no choices and is not an integer')
    }
    const buildEnvs = new Map<string, string>()
    for (const [name, s] of Object.entries(this.d.settings)) {
      if (!s.build_env) continue
      const other = buildEnvs.get(s.build_env)
      if (other) this.bad(`settings.${name}.build_env`, `${s.build_env} is already the build variable of ${other}`)
      else buildEnvs.set(s.build_env, `settings.${name}`)
    }
  }

  // -- config: the typed table's views and the layer rows ----------------------

  private config(): void {
    const c = this.d.config
    if (!c) return
    c.positive_keys?.forEach((key, i) => {
      const s = this.d.settings[key]
      if (!s) this.bad(`config.positive_keys[${i}]`, `"${key}" is not a setting`)
      else if (s.type !== 'positive') this.bad(`config.positive_keys[${i}]`, `"${key}" is a ${s.type} setting, not a positive number`)
    })
    const known = (at: string, keys: string[]): void => {
      for (const key of keys) if (!this.d.settings[key]) this.bad(at, `"${key}" is not a setting`)
    }
    c.rules?.forEach((rule, i) => {
      known(`config.rules[${i}].when`, Object.keys(rule.when))
      rule.checks.forEach((check, j) => {
        known(`config.rules[${i}].checks[${j}].if`, Object.keys(check.if ?? {}))
        known(`config.rules[${i}].checks[${j}].missing`, [...check.missing])
        for (const ref of check.message.matchAll(/\{(\w+)\}/g)) known(`config.rules[${i}].checks[${j}].message`, [ref[1]!])
      })
    })
    const layers = c.layers
    if (!layers) return
    const groups = new Set<string>()
    layers.sections.forEach((sec, i) => {
      if (groups.has(sec.group)) this.bad(`config.layers.sections[${i}].group`, `"${sec.group}" is listed twice`)
      groups.add(sec.group)
    })
    const ids = new Map<string, number>()
    const flags = new Map<string, string>()
    for (const [i, row] of layers.rows.entries()) {
      const at = `config.layers.rows[${i}]`
      if (ids.has(row.id)) this.bad(`${at}.id`, `"${row.id}" is already the id of rows[${ids.get(row.id)}]`)
      else ids.set(row.id, i)
      if (!groups.has(row.group)) this.bad(`${at}.group`, `"${row.group}" is not one of the sections`)
      if (row.flag) {
        const other = flags.get(row.flag)
        if (other) this.bad(`${at}.flag`, `${row.flag} is already the flag of ${other}`)
        else flags.set(row.flag, at)
      }
      if (row.follows !== undefined && (row.flag || row.requires || row.caution)) this.bad(`${at}.follows`, 'a layer that follows another has no flag, requires or caution of its own')
    }
    for (const [i, row] of layers.rows.entries()) {
      const at = `config.layers.rows[${i}]`
      if (row.follows !== undefined) {
        const lead = layers.rows.find((r) => r.id === row.follows)
        if (row.follows === row.id) this.bad(`${at}.follows`, `"${row.id}" cannot follow itself`)
        else if (!lead) this.bad(`${at}.follows`, `"${row.follows}" is not one of the rows`)
        else if (lead.follows !== undefined) this.bad(`${at}.follows`, `"${row.follows}" follows another row itself: follow that one`)
      }
      row.requires?.forEach((id, j) => {
        if (!ids.has(id)) this.bad(`${at}.requires[${j}]`, `"${id}" is not one of the rows`)
        else if (id === row.id) this.bad(`${at}.requires[${j}]`, `"${id}" cannot require itself`)
      })
    }
  }

  private model(): void {
    const m = this.d.model
    const callsModel = Object.keys(this.d.judgements ?? {}).length > 0 || Object.keys(this.d.judges ?? {}).length > 0
    if (!m) {
      if (callsModel) this.bad('model', 'the design has judgements or judges, which call a model, but no `model` with a spending cap setting')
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
    if (cap && m.cap === 'optional' && cap.default !== undefined) this.bad('model.cap_setting', `"${m.cap_setting}" has a default but the cap is optional: with a default the cap is always set. Remove the default, or drop \`cap: optional\``)
  }

  // -- judges ----------------------------------------------------------------------

  /** Whether a JSON value is of the kind an answer field holds. */
  private judgeValueFits(f: { type: string; choices?: string[] }, v: unknown): boolean {
    if (f.type === 'boolean') return typeof v === 'boolean'
    if (f.type === 'number') return typeof v === 'number'
    if (f.type === 'integer') return typeof v === 'number' && Number.isInteger(v)
    if (f.type === 'strings') return Array.isArray(v) && v.every((x) => typeof x === 'string')
    return typeof v === 'string' && (f.choices === undefined || f.choices.includes(v))
  }

  private judges(): void {
    const judges = this.d.judges
    if (!judges) return
    this.partsFor('judges', ['parts.judge'])
    if (!this.d.model) this.bad('judges', 'a judge calls a model: the design needs a `model` with a spending cap setting')
    for (const [name, j] of Object.entries(judges)) {
      const at = `judges.${name}`
      if (!j.system.includes(j.marker)) this.bad(`${at}.marker`, 'is not in `system`: it must be a phrase from the prompt, or the call cannot be told apart')
      if (j.untrusted_input && j.input !== 'text') this.bad(`${at}.untrusted_input`, 'wraps a text: it needs `input: text`')
      if (j.skip && j.input !== 'text') this.bad(`${at}.skip`, 'is for an empty text: it needs `input: text`')
      const fields = Object.entries(j.answer)
      if (fields.length === 0) this.bad(`${at}.answer`, 'has no field: say what the model answers')
      for (const [k, f] of fields) {
        if (f.choices && f.type !== 'string') this.bad(`${at}.answer.${k}.choices`, 'belongs to a `string` field')
      }
      // The shape of the verdict: the whole answer, or one field of it.
      const field = j.verdict.field
      const target = field !== undefined ? j.answer[field] : undefined
      if (field !== undefined && !target) this.bad(`${at}.verdict.field`, `"${field}" is not a field of the answer`)
      const fits = (v: unknown, path: string): void => {
        if (v === undefined) return this.bad(path, 'is needed: the fail-safe and a skip give a verdict, never nothing')
        if (field !== undefined) {
          if (target && !this.judgeValueFits(target, v)) this.bad(path, `must be a ${target.type}${target.choices ? ` of ${target.choices.join(', ')}` : ''}, the type of "${field}"`)
          return
        }
        if (typeof v !== 'object' || v === null || Array.isArray(v)) return this.bad(path, 'must be an object with the answer\'s fields (the verdict is the whole answer)')
        const o = v as Record<string, unknown>
        for (const [k, f] of fields) {
          if (o[k] === undefined) {
            if (!f.optional) this.bad(path, `is missing "${k}", a field of the answer`)
          } else if (!this.judgeValueFits(f, o[k])) this.bad(`${path}.${k}`, `must be a ${f.type}${f.choices ? ` of ${f.choices.join(', ')}` : ''}`)
        }
        for (const k of Object.keys(o)) if (!j.answer[k]) this.bad(`${path}.${k}`, 'is not a field of the answer')
      }
      fits(j.fail_safe.verdict, `${at}.fail_safe.verdict`)
      if (j.skip) fits(j.skip.verdict, `${at}.skip.verdict`)
      const seen = new Set<string>()
      if (j.used_by === undefined && this.d.claims?.judge !== name) this.bad(`${at}.used_by`, 'is needed: say which stage of a turn calls the judge (only a judge of `claims` is called without one)')
      for (const [i, u] of (j.used_by ?? []).entries()) {
        const here = `${at}.used_by[${i}]`
        const turn = this.d.turn?.[u.turn]
        if (!turn) {
          this.bad(`${here}.turn`, `"${u.turn}" is not in turn`)
          continue
        }
        const stage = turn.stages.find((s) => s.id === u.stage)
        if (!stage) this.bad(`${here}.stage`, `"${u.stage}" is not a stage of turn "${u.turn}"`)
        else if (!stage.use.startsWith('app:')) this.bad(`${here}.stage`, `"${u.stage}" is a built-in stage (${stage.use}); a judge is called from an \`app:<name>\` stage, whose function you write`)
        if (seen.has(`${u.turn}/${u.stage}`)) this.bad(here, 'is listed twice')
        seen.add(`${u.turn}/${u.stage}`)
      }
    }
  }

  // -- ports, records, judgements ---------------------------------------------

  private ports(): void {
    for (const [name, p] of Object.entries(this.d.ports ?? {})) {
      const at = `ports.${name}`
      if (p.kind === 'extractor') continue
      if (p.kind === 'mailbox') {
        this.mailboxPort(name, p)
        continue
      }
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

  /** A mailbox is read only while its setting is on, and that setting starts off: the same default as the mail privacy gate. */
  private mailboxPort(name: string, p: DesignMailboxPort): void {
    const at = `ports.${name}`
    const read = this.d.settings[p.read_setting]
    if (!read) this.bad(`${at}.read_setting`, `"${p.read_setting}" is not a setting`)
    else if (read.type !== 'boolean') this.bad(`${at}.read_setting`, `"${p.read_setting}" must be a boolean setting`)
    else if (read.default === true) this.bad(`${at}.read_setting`, `"${p.read_setting}" must not default to on: a model reads no mail until its owner says so`)
    for (const [key, list] of [['exclude_folders', p.exclude_folders], ['exclude_senders', p.exclude_senders]] as const) {
      const seen = new Set<string>()
      for (const e of list ?? []) {
        if (seen.has(e.trim().toLowerCase())) this.bad(`${at}.${key}`, `"${e}" is listed twice`)
        seen.add(e.trim().toLowerCase())
      }
    }
    if (p.all_folders_except && p.folder) this.bad(`${at}.all_folders_except`, 'reads every folder but some; it cannot also name one `folder`')
    if (p.all_folders_except && new Set(p.all_folders_except).size !== p.all_folders_except.length) this.bad(`${at}.all_folders_except`, 'a kind is listed twice')
    for (const e of p.exclude_senders ?? []) if (!/^@?[^\s@]+(@[^\s@]+)?$/.test(e)) this.bad(`${at}.exclude_senders`, `"${e}" must be an address or @domain`)
    // a mailbox is not a folder: a decision that names one as its folder is refused where it is checked (folderPort); a judgement may read one (mailboxOf)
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
      if (!this.folderPort(j.source.port) && !this.mailboxOf(j.source.port)) this.bad(`${at}.source.port`, `"${j.source.port}" is not a folder port or a mailbox port. Outside text reaches a model only from a folder port, whose documents are wrapped, or a mailbox port, whose mail passes the privacy gate and is wrapped.`)
      if (!this.d.records?.[j.records]) this.bad(`${at}.records`, `"${j.records}" is not in records`)
      const props = j.entry.properties
      if (!props[j.id_field]) this.bad(`${at}.id_field`, `"${j.id_field}" is not a property of the entry`)
      else if (props[j.id_field]!.type !== 'string') this.bad(`${at}.id_field`, 'the id field must be a string property')
      for (const r of j.entry.required ?? []) if (!props[r]) this.bad(`${at}.entry.required`, `"${r}" is not a property`)
      const scalar = (p: { type: string; enum?: unknown; maxLength?: number }, where: string): void => {
        if (p.maxLength !== undefined && (p.type !== 'string' || p.enum)) this.bad(`${where}.maxLength`, 'a length limit is for a string without `enum`')
      }
      for (const [key, p] of Object.entries(props)) {
        if (p.type === 'object') {
          for (const [k, q] of Object.entries(p.properties)) scalar(q, `${at}.entry.properties.${key}.properties.${k}`)
          for (const r of p.required ?? []) if (!p.properties[r]) this.bad(`${at}.entry.properties.${key}.required`, `"${r}" is not a property`)
          continue
        }
        if (p.type !== 'array') {
          scalar(p, `${at}.entry.properties.${key}`)
          continue
        }
        for (const [k, q] of Object.entries(p.items.properties)) scalar(q, `${at}.entry.properties.${key}.items.properties.${k}`)
        for (const r of p.items.required ?? []) if (!p.items.properties[r]) this.bad(`${at}.entry.properties.${key}.items.required`, `"${r}" is not a property`)
      }
      if (j.own_untrusted_notice && !j.system.includes('untrusted_external_content')) this.bad(`${at}.own_untrusted_notice`, 'the system text does not mention <untrusted_external_content>, so nothing would tell the model what the tags mean')
      if (j.chunk_before_render && !this.mailboxOf(j.source.port)) this.bad(`${at}.chunk_before_render`, 'is for a judgement over a mailbox port')
      if (j.thread_view && !this.mailboxOf(j.source.port)) this.bad(`${at}.thread_view`, 'is for a judgement over a mailbox port')
      if (j.junk) {
        if (!this.mailboxOf(j.source.port)) this.bad(`${at}.junk`, 'is for a judgement over a mailbox port')
        if (j.list_key !== 'junk') this.bad(`${at}.list_key`, 'a junk judgement is answered as {"junk": [...]}: the list key must be "junk"')
        const want = ['threadId', 'verdict', 'reason']
        for (const k of want) if (!props[k]) this.bad(`${at}.entry.properties`, `a junk judgement needs "${k}" in the entry`)
        const verdict = props.verdict
        if (verdict && (verdict.type !== 'string' || ![...(('enum' in verdict && verdict.enum) || [])].every((v) => ['likely_spam', 'not_spam', 'unsure'].includes(String(v))) || !('enum' in verdict && verdict.enum))) this.bad(`${at}.entry.properties.verdict`, 'must be a string enum of likely_spam, not_spam, unsure')
        for (const k of ['basis', 'userOverridden', 'judgedAt']) if (!j.record_fields?.[k]) this.bad(`${at}.record_fields.${k}`, `a junk judgement keeps "${k}" in its record`)
        if (!j.pin || j.pin.field !== 'userOverridden' || j.pin.equals !== true) this.bad(`${at}.pin`, 'must be {field: "userOverridden", equals: true}: a verdict set by hand is never changed')
        for (const [key, ref] of [['profiles', j.junk.profiles], ['reply_guard', j.junk.reply_guard]] as const) {
          if (!ref) continue
          const other = Object.values(this.d.judgements ?? {}).find((x) => x.records === ref.records)
          if (!other) this.bad(`${at}.junk.${key}.records`, `"${ref.records}" is not the records of a judgement`)
          else if (other === j) this.bad(`${at}.junk.${key}.records`, 'cannot be this judgement\'s own records')
          else {
            const need = key === 'profiles' ? ['kind', 'reason'] : ['needsReply']
            for (const k of need) if (!other.entry.properties[k]) this.bad(`${at}.junk.${key}.records`, `the judgement of "${ref.records}" has no "${k}" in its entry`)
            if (key === 'reply_guard' && other.entry.properties.needsReply && other.entry.properties.needsReply.type !== 'boolean') this.bad(`${at}.junk.${key}.records`, '"needsReply" must be a boolean')
          }
        }
      }
      const fields = j.record_fields ?? {}
      for (const key of Object.keys(fields)) if (props[key]) this.bad(`${at}.record_fields.${key}`, 'is also a property of the entry: a record field is not in the answer')
      for (const [key, form] of Object.entries(j.normalise ?? {})) {
        const p = props[key]
        if (!p) this.bad(`${at}.normalise.${key}`, `"${key}" is not a property of the entry`)
        else if (p.type !== 'string' || ('enum' in p && p.enum)) this.bad(`${at}.normalise.${key}`, `${form} is for a string without \`enum\``)
        else if ((j.entry.required ?? []).includes(key)) this.bad(`${at}.normalise.${key}`, 'must be optional: a value that is not a date is left out of the record')
      }
      if (j.pin) {
        const p = props[j.pin.field] ?? (fields[j.pin.field] ? { type: typeof ('value' in fields[j.pin.field]! ? (fields[j.pin.field] as { value: unknown }).value : 'x') } : undefined)
        if (!p) this.bad(`${at}.pin.field`, `"${j.pin.field}" is not a property of the entry or a record field`)
        else if (p.type === 'array' || p.type === 'object') this.bad(`${at}.pin.field`, 'a pin reads a single value, not a list or an object')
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
      if (isChatOperation(dec.operation)) {
        this.chatDecision(name, dec as DesignChatDecision)
        continue
      }
      const part = this.partRef(dec.part, `${at}.part`)
      const template = part && decisionTemplate(part, dec.operation)
      if (part && !template) this.bad(`${at}.part`, `"${part.id}" has no code template as a decision (available: ${this.templateParts('decision').join(', ')})`)
      if (part && template) {
        if (part.approval !== 'built_in') this.bad(`${at}.part`, `"${part.id}" is not an approval step, so a person would not see what it does first`)
        if (!part.operations.some((o) => o.export === template.operation)) this.bad(`${at}.part`, `"${part.id}" has no operation ${template.operation}`)
        this.requiredPorts(part, template.provides, `${at}.part`)
      }
      if (isMailOperation(dec.operation)) {
        this.mailDecision(name, dec as DesignMailDecision, decisions)
        continue
      }
      if (dec.operation === 'undo') {
        const of = decisions[dec.of]
        if (!of) this.bad(`${at}.of`, `"${dec.of}" is not a decision`)
        else if (of.operation !== 'move') this.bad(`${at}.of`, `"${dec.of}" is not a move: only a move has an undo`)
        continue
      }
      const move = dec as DesignMoveDecision
      this.moveDecision(name, move)
      const undone = Object.values(decisions).some((o) => o.operation === 'undo' && o.of === name)
      if (!undone && !move.irreversible) this.bad(at, 'this changes files and nothing undoes it. Add an undo decision with `of`, or say `irreversible: true`.')
    }
  }

  /** A held write, shell command or email (Chat's own approvals): the part must exist, the tools must say which decision holds them. */
  private chatDecision(name: string, dec: DesignChatDecision): void {
    const at = `decisions.${name}`
    const part = this.partRef(dec.part, `${at}.part`)
    if (part && part.id !== 'parts.approval_kinds') this.bad(`${at}.part`, `a ${dec.operation} decision is written with parts.approval_kinds, not "${part.id}"`)
    const holds = Object.entries(this.d.tools ?? {}).filter(([, t]) => t.stage?.decision === name)
    if (holds.length === 0) this.bad(at, `no tool names this decision as its \`stage.decision\`: nothing would put a ${dec.operation} up for approval`)
    for (const [tool, t] of holds) {
      const want = dec.operation === 'write' || dec.operation === 'rename' ? 'write' : dec.operation === 'shell' ? 'execute' : 'network'
      if (dec.operation !== 'email' && t.harness_class !== want) this.bad(`tools.${tool}.harness_class`, `the tool is held by the ${dec.operation} decision "${name}", so it is a "${want}" tool, not "${t.harness_class}"`)
      if (t.effect !== 'outward') this.bad(`tools.${tool}.effect`, `the tool is held by the ${dec.operation} decision "${name}": it must be an outward tool`)
      if (dec.operation === 'rename') {
        const prop = dec.file_property ?? 'path'
        const p = t.input?.properties?.[prop]
        if (!p || p.type !== 'string') this.bad(`tools.${tool}.input.properties.${prop}`, `the tool is held by the rename decision "${name}": its input needs a string property "${prop}" (the file's name)`)
        else if (!t.input?.required?.includes(prop)) this.bad(`tools.${tool}.input.required`, `"${prop}" must be required: the file to move is always named`)
      }
    }
    if (dec.operation === 'rename' && (dec.to_folder.startsWith('/') || dec.to_folder.split('/').includes('..') || dec.to_folder.startsWith('.'))) this.bad(`${at}.to_folder`, 'must be a folder inside the workspace (no leading slash or dot, no "..")')
  }

  /** What an action that puts up a mail decision takes: the properties by operation (all text), and whether each is required. */
  private static readonly MAIL_INPUTS: Record<string, Record<string, boolean>> = {
    send: { to: true, subject: true, body: true, cc: false, bcc: false, thread_id: false },
    organise: { message_ids: true, change: true, folder: false },
    junk_move: { message_ids: true },
    restore: { action_id: false },
  }
  static readonly ORGANISE_CHANGES = ['move', 'label', 'unlabel', 'archive', 'read', 'unread', 'star', 'unstar']

  private mailDecision(name: string, dec: DesignMailDecision, decisions: Record<string, DesignDecision>): void {
    const at = `decisions.${name}`
    if (dec.operation === 'restore') {
      const ofs = restoreTargets(dec)
      if (new Set(ofs).size !== ofs.length) this.bad(`${at}.of`, 'a decision is listed twice')
      for (const name of ofs) {
        const of = decisions[name]
        if (!of) this.bad(`${at}.of`, `"${name}" is not a decision`)
        else if (of.operation !== 'organise' && of.operation !== 'junk_move') this.bad(`${at}.of`, `"${name}" is not an organise or junk_move decision: only those have a restore`)
      }
    } else {
      if (!this.mailboxOf(dec.port)) this.bad(`${at}.port`, `"${dec.port}" is not a mailbox port`)
      if (dec.operation === 'send') {
        const setting = this.d.settings[dec.send_setting]
        if (!setting) this.bad(`${at}.send_setting`, `"${dec.send_setting}" is not a setting`)
        else if (setting.type !== 'boolean') this.bad(`${at}.send_setting`, `"${dec.send_setting}" must be a boolean setting`)
        else if (setting.default === true) this.bad(`${at}.send_setting`, `"${dec.send_setting}" must not default to on: nothing is sent from a mailbox until its owner says so`)
      } else {
        if (dec.operation === 'organise' && dec.apply_without_asking) {
          const id = dec.apply_without_asking.feature
          this.featureRef(id, `${at}.apply_without_asking.feature`)
          const f = this.d.features?.find((x) => x.id === id)
          if (f && f.default === true) this.bad(`${at}.apply_without_asking.feature`, `"${id}" is on by default: changes would skip their approval until the owner turned it off`)
          if (f && f.locked) this.bad(`${at}.apply_without_asking.feature`, `"${id}" is locked: a person could never turn it on`)
        }
        const restored = Object.values(decisions).some((o) => o.operation === 'restore' && restoreTargets(o).includes(name))
        if (!restored && !dec.irreversible) this.bad(at, 'this changes mail and nothing puts it back. Add a restore decision with `of`, or say `irreversible: true`.')
      }
    }
    const users = Object.entries(this.d.actions).filter(([, a]) => a.decision === name)
    if (users.length !== 1) { this.bad(at, `a mail decision is put up by exactly one action (${users.length === 0 ? 'none uses it' : users.map(([n]) => n).join(', ')})`); return }
    const [actionName, action] = users[0]!
    const where = `actions.${actionName}.flow`
    const nodes = action.flow.nodes as unknown as LooseNode[]
    for (const n of nodes) if (n.type !== 'input' && n.type !== 'output') this.bad(`${where}.nodes`, `"${n.id}": the action of a mail decision only takes its input and puts the decision up; it has no steps of its own`)
    const input = nodes.find((n) => n.type === 'input')
    const props = asObject(input?.output_schema?.properties)
    const required = new Set((input?.output_schema?.required as string[] | undefined) ?? [])
    const allowed = Checker.MAIL_INPUTS[dec.operation]!
    for (const [key, must] of Object.entries(allowed)) {
      const p = props[key] === undefined ? undefined : asObject(props[key])
      if (!p) { if (must) this.bad(`${where}.nodes`, `the input of "${actionName}" needs "${key}" (text), which "${name}" is shown from`); continue }
      if (p.type !== 'string') this.bad(`${where}.nodes`, `"${key}" must be text`)
      if (must && !required.has(key)) this.bad(`${where}.nodes`, `"${key}" must be required`)
      if (key === 'change') {
        const values = (p.enum as unknown[] | undefined) ?? []
        if (values.length === 0 || values.some((v) => !Checker.ORGANISE_CHANGES.includes(String(v)))) this.bad(`${where}.nodes`, `"change" must list its values, from ${Checker.ORGANISE_CHANGES.join(', ')}`)
      }
    }
    for (const key of Object.keys(props)) if (!(key in allowed)) this.bad(`${where}.nodes`, `"${key}" is not an input of a ${dec.operation} decision (it takes ${Object.keys(allowed).join(', ')})`)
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
    for (const j of judged) if (this.mailboxOf(j.source.port)) this.bad(`${at}.plan.records`, 'these answers are about mail, and a move decision moves files')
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

  private chatApp(): void {
    const c = this.d.chat_app
    if (!c) return
    const turn = this.d.turn?.[c.turn]
    if (!turn) {
      this.bad('chat_app.turn', `"${c.turn}" is not in turn`)
      return
    }
    if (!this.d.model) this.bad('chat_app', 'a chat app calls a model: add `model` (with its spending cap setting)')
    const loops = [...new Set(turn.stages.map((s) => s.use).filter((u) => u.startsWith('loop:')).map((u) => u.slice(5)))].filter((n) => this.d.loops?.[n]?.pause)
    for (const [i, stage] of turn.stages.entries()) {
      if (['plans', 'goals', 'harness'].includes(stage.use)) this.bad(`turn.${c.turn}.stages[${i}].use`, `"${stage.use}" is not carried by chat_app yet: the generated chat gives a turn its model, loops and memory only. Write the app's own entry by hand, or remove chat_app`)
    }
    for (const key of ['before', 'abort', 'next_steps', 'review', 'history'] as const) {
      if (turn.guard?.[key]) this.bad(`turn.${c.turn}.guard.${key}`, `a turn guard is carried by chat_app with \`retry\` and \`usage\` only: "${key}" needs ports the generated chat does not have. Remove it, or write the app's own entry`)
    }
    if (turn.guard?.retry && !turn.audit) this.bad(`turn.${c.turn}.guard.retry`, 'a reply is corrected after the audit flags it: the turn needs an `audit`')
    if (loops.length > 1) this.bad('chat_app.turn', `the turn has more than one loop that pauses for approval (${loops.join(', ')}): a held call is carried on in one loop`)
    const held = Object.entries(this.d.decisions ?? {}).filter(([, dec]) => dec.operation === 'write' || dec.operation === 'shell' || dec.operation === 'rename')
    if (held.length && !c.workspace_setting) this.bad('chat_app.workspace_setting', 'a held write or shell command needs the folder it works in: name a folder setting')
    if (c.workspace_setting && this.d.settings[c.workspace_setting]?.type !== 'string') this.bad('chat_app.workspace_setting', `"${c.workspace_setting}" must be a string setting`)
    if (c.gates) {
      const loopsUsed = [...new Set(turn.stages.map((s) => s.use).filter((u) => u.startsWith('loop:')).map((u) => u.slice(5)))]
      const plain = new Set(loopsUsed.flatMap((n) => this.d.loops?.[n]?.tools ?? []).filter((t) => !this.d.tools?.[t]?.stage))
      const names = new Set<string>()
      for (const [i, g] of c.gates.entries()) {
        if (names.has(g.switch)) this.bad(`chat_app.gates[${i}].switch`, `"${g.switch}" is a switch of this chat already`)
        names.add(g.switch)
        for (const [k, t] of g.withhold.entries()) {
          if (!plain.has(t)) this.bad(`chat_app.gates[${i}].withhold[${k}]`, `"${t}" is not a tool with a body in the turn's loops (a tool held for a yes is never run by the loop, so there is nothing to withhold)`)
        }
      }
    }
    const built = ['ask', ...(loops.length ? ['approve', 'decline'] : []), ...(this.d.memory ? ['confirm-fact', 'reject-fact'] : [])]
    for (const name of built) {
      if (this.d.actions[name] || this.d.custom_actions?.[name]) this.bad(`${this.d.actions[name] ? 'actions' : 'custom_actions'}.${name}`, `"${name}" is made by chat_app: remove it, or remove chat_app`)
    }
    const known = new Set([...built, 'help', 'config', ...(this.d.features?.length ? ['features'] : []), ...Object.keys(this.d.actions), ...Object.keys(this.d.custom_actions ?? {})])
    for (const [i, row] of (this.d.commands?.table ?? []).entries()) {
      if (row.handler || !this.d.commands!.surfaces.includes('cli') || (row.surfaces !== 'both' && row.surfaces !== 'cli-only')) continue
      const word = row.name.replace(/^\//, '').split(' ')[0]!
      if (!known.has(word)) this.bad(`commands.table[${i}].name`, `"${row.name}" is not a command of the command line (${[...known].join(', ')}): name a handler for it, or give it another surface`)
    }
  }

  private appSteps(): void {
    for (const [name, step] of Object.entries(this.d.app_steps ?? {})) {
      for (const r of step.output.required ?? []) if (!step.output.properties[r]) this.bad(`app_steps.${name}.output.required`, `"${r}" is not a property`)
    }
  }

  private customActions(): void {
    for (const [name, action] of Object.entries(this.d.custom_actions ?? {})) {
      const at = `custom_actions.${name}`
      if (RESERVED_ACTIONS.includes(name)) this.bad(at, `"${name}" is a command the app already has (${RESERVED_ACTIONS.join(', ')}). Choose another name.`)
      if (this.d.actions[name]) this.bad(at, `"${name}" is also in actions: an action is a flow or a custom action, not both`)
      for (const side of ['input', 'output'] as const) {
        for (const r of action[side].required ?? []) if (!action[side].properties[r]) this.bad(`${at}.${side}.required`, `"${r}" is not a property`)
      }
      if (action.body !== undefined) this.customBody(name, action)
      if (action.fn !== undefined) {
        if (action.body !== undefined) this.bad(`${at}.fn`, '`fn` and `body` both write the action: use one')
        const m = this.d.app_modules?.[action.fn.module]
        if (!m) this.bad(`${at}.fn.module`, `"${action.fn.module}" is not in app_modules`)
        else if (!m.exports.includes(action.fn.export)) this.bad(`${at}.fn.export`, `"${action.fn.export}" is not an export of "${action.fn.module}" (${m.exports.join(', ')})`)
      } else if (action.effect !== undefined) this.bad(`${at}.effect`, '`effect` describes the function of `fn`: there is none')
    }
  }

  private appModules(): void {
    const seen = new Map<string, string>()
    for (const [name, m] of Object.entries(this.d.app_modules ?? {})) {
      const at = `app_modules.${name}`
      if (!/^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.ts$/.test(m.path) || m.path.split('/').some((x) => x === '..' || x === '.' || x === '')) this.bad(`${at}.path`, `"${m.path}" must be a path inside the project that ends .ts (no "..")`)
      else if (m.path.endsWith('.d.ts') || m.path.endsWith('.test.ts')) this.bad(`${at}.path`, 'must be a module of the app, not a declaration or a test')
      const other = seen.get(m.path)
      if (other) this.bad(`${at}.path`, `is also the path of "${other}"`)
      seen.set(m.path, name)
      for (const e of m.exports) if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(e)) this.bad(`${at}.exports`, `"${e}" is not a name a module can export`)
      if (new Set(m.exports).size !== m.exports.length) this.bad(`${at}.exports`, 'names an export twice')
    }
  }

  /** Each operation names a function that exists (an export of a described part or of a declared module) and a shape that function can be called with. */
  private recordOps(): void {
    for (const [name, op] of Object.entries(this.d.record_ops ?? {})) {
      const at = `record_ops.${name}`
      if (this.d.actions[name] || this.d.custom_actions?.[name]) this.bad(at, `"${name}" is also an action: use another name`)
      const args = op.args ?? []
      const seen = new Set<string>()
      args.forEach((a, i) => {
        if (seen.has(a.name)) this.bad(`${at}.args[${i}].name`, `"${a.name}" is named twice`)
        seen.add(a.name)
        if (a.enum && a.type !== 'string') this.bad(`${at}.args[${i}].enum`, 'only a text argument can be one of a list')
        const later = args.slice(0, i).some((b) => b.optional)
        if (later && !a.optional) this.bad(`${at}.args[${i}].optional`, 'an argument after an optional one must be optional too')
      })
      if ('part' in op.fn) {
        const part = this.part(op.fn.part)
        if (!part) {
          this.bad(`${at}.fn.part`, `the part descriptions have no "${op.fn.part}"`)
          continue
        }
        const exported = part.operations.some((o) => o.export === op.fn.export) && (part.implementation?.exports ?? []).includes(op.fn.export)
        if (!exported) this.bad(`${at}.fn.export`, `"${op.fn.export}" is not an export of ${op.fn.part} (${part.operations.map((o) => o.export).join(', ') || 'none'})`)
        if (op.fn.export === 'declaredOp' && op.fn.part === 'parts.article_ops') this.declaredRecordOp(at, op)
        else if (op.fn.part === 'parts.article_ops' && ['createRecordOps', 'saves', 'gives'].includes(op.fn.export)) this.bad(`${at}.fn.export`, `"${op.fn.export}" builds the methods or an outcome: it is not an operation of the table (use declaredOp, or an app module's function)`)
      } else {
        const m = this.d.app_modules?.[op.fn.module]
        if (!m) this.bad(`${at}.fn.module`, `"${op.fn.module}" is not in app_modules`)
        else if (!m.exports.includes(op.fn.export)) this.bad(`${at}.fn.export`, `"${op.fn.export}" is not an export of "${op.fn.module}" (${m.exports.join(', ')})`)
        if (op.args === undefined && op.result !== undefined) this.bad(`${at}.result`, 'a module function without `args` brings its own result type: leave `result` out, or declare `args`')
      }
      ;(op.cases ?? []).forEach((c, i) => this.recordOpCase(`${at}.cases[${i}]`, args, c))
      if (op.context && !('module' in op.fn)) this.bad(`${at}.context`, 'only a function of an app module can be a factory of the context')
      if (op.config !== undefined && !(('part' in op.fn) && op.fn.export === 'declaredOp') && !('module' in op.fn)) this.bad(`${at}.config`, `"${op.fn.export}" takes no config`)
    }
  }

  /** A declared case must call the operation with arguments of the kinds it declares, and say one outcome: a refusal, or what is given and saved. */
  private recordOpCase(at: string, args: readonly NonNullable<NonNullable<AppDesignType['record_ops']>[string]['args']>[number][], c: NonNullable<NonNullable<AppDesignType['record_ops']>[string]['cases']>[number]): void {
    const given = c.args ?? []
    const needed = args.filter((a) => !a.optional).length
    if (given.length < needed || given.length > args.length) this.bad(`${at}.args`, `the operation takes ${needed === args.length ? needed : `${needed} to ${args.length}`} argument(s) after the record id; the case gives ${given.length}`)
    given.forEach((v, i) => {
      const a = args[i]
      if (!a) return
      const ok = a.type === 'string_list' ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === a.type
      if (!ok) this.bad(`${at}.args[${i}]`, `"${a.name}" is ${a.type === 'string_list' ? 'a list of texts' : a.type === 'string' ? 'text' : `a ${a.type}`}`)
      else if (a.enum && !a.enum.includes(v as string)) this.bad(`${at}.args[${i}]`, `"${a.name}" is one of ${a.enum.join(', ')}`)
    })
    if (c.error !== undefined && (c.result !== undefined || c.saved !== undefined)) this.bad(`${at}.error`, 'a refusal gives no result and saves nothing: leave `result` and `saved` out')
  }

  /** `declaredOp` is built from a declared operation: its kind, where it works and which arguments it reads must fit the arguments the design declares. */
  private declaredRecordOp(at: string, op: NonNullable<AppDesignType['record_ops']>[string]): void {
    const spec = op.config as Record<string, unknown> | undefined
    if (!spec) return this.bad(`${at}.config`, '`declaredOp` is built from a declared operation: `config` is needed')
    const args = op.args ?? []
    const kinds = ['set_field', 'patch_item', 'remove_item', 'pick_index']
    const kind = spec.kind
    if (typeof kind !== 'string' || !kinds.includes(kind)) return this.bad(`${at}.config.kind`, `must be one of ${kinds.join(', ')}`)
    const allowed: Record<string, string[]> = { set_field: ['kind', 'path', 'arg'], patch_item: ['kind', 'list', 'set', 'missing'], remove_item: ['kind', 'list', 'refs'], pick_index: ['kind', 'list', 'missing'] }
    for (const k of Object.keys(spec)) if (!allowed[kind]!.includes(k)) this.bad(`${at}.config.${k}`, `${kind} does not read "${k}"`)
    const pathOf = (key: 'path' | 'list'): void => {
      const v = spec[key]
      if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string' && x !== '')) this.bad(`${at}.config.${key}`, 'must be a list of keys from the record down (`["meta", "comments"]`)')
    }
    const argIndex = (v: unknown, where: string): void => {
      if (!Number.isInteger(v) || (v as number) < 0) return this.bad(where, 'must be the position of an argument (0, 1, ...)')
      if ((v as number) >= args.length) this.bad(where, `argument ${v} is not declared: the operation declares ${args.length}`)
    }
    const first = args[0]
    if (kind !== 'set_field' && first?.optional) this.bad(`${at}.args[0].optional`, 'the first argument (the id or index) is needed')
    if (kind === 'set_field') {
      pathOf('path')
      argIndex(spec.arg, `${at}.config.arg`)
    } else {
      pathOf('list')
      if (!first) this.bad(`${at}.args`, `${kind} reads the id (or the index) as the first argument: declare it`)
      else if (kind === 'pick_index' ? first.type !== 'number' : first.type !== 'string') this.bad(`${at}.args[0].type`, `${kind} reads its first argument as ${kind === 'pick_index' ? 'a number (the index)' : 'text (the id)'}`)
      if (kind === 'pick_index' && typeof spec.missing !== 'string') this.bad(`${at}.config.missing`, 'pick_index needs the text of the failure (`{index}` is replaced)')
      if (kind === 'patch_item' && spec.missing !== undefined && typeof spec.missing !== 'string') this.bad(`${at}.config.missing`, 'must be text')
      if (kind === 'remove_item' && spec.refs !== undefined && typeof spec.refs !== 'string') this.bad(`${at}.config.refs`, 'must be the name of a field')
    }
    if (kind === 'patch_item') {
      const set = spec.set
      if (typeof set !== 'object' || set === null || Array.isArray(set) || Object.keys(set).length === 0) this.bad(`${at}.config.set`, 'must name the fields to change')
      else for (const [field, source] of Object.entries(set)) this.fieldSource(`${at}.config.set.${field}`, source, args.length)
    }
    const result = op.result ?? 'none'
    if (kind === 'pick_index' && result !== 'record') this.bad(`${at}.result`, 'pick_index gives the entry it picked: `result` must be `record`')
    if (kind !== 'pick_index' && result !== 'none') this.bad(`${at}.result`, `${kind} saves and gives nothing: \`result\` must be \`none\``)
  }

  private fieldSource(at: string, source: unknown, argCount: number): void {
    if (typeof source !== 'object' || source === null || Array.isArray(source)) return this.bad(at, 'must be one of: { arg }, { value }, { unset: true }, { now: true }, { item }, { mapItem, map }, { object }')
    const o = source as Record<string, unknown>
    const keys = Object.keys(o)
    const only = (...allowed: string[]): void => {
      for (const k of keys) if (!allowed.includes(k)) this.bad(`${at}.${k}`, `is not read here (allowed: ${allowed.join(', ')})`)
    }
    if ('arg' in o) {
      only('arg', 'blankIsUndefined', 'orItem')
      if (!Number.isInteger(o.arg) || (o.arg as number) < 0 || (o.arg as number) >= argCount) this.bad(`${at}.arg`, `must be the position of a declared argument (the operation declares ${argCount})`)
    } else if ('value' in o) only('value')
    else if ('unset' in o) {
      only('unset')
      if (o.unset !== true) this.bad(`${at}.unset`, 'must be true')
    }
    else if ('now' in o) {
      only('now')
      if (o.now !== true) this.bad(`${at}.now`, 'must be true')
    } else if ('item' in o) {
      only('item')
      if (typeof o.item !== 'string') this.bad(`${at}.item`, 'must be a field name')
    } else if ('mapItem' in o) {
      only('mapItem', 'map')
      if (typeof o.mapItem !== 'string') this.bad(`${at}.mapItem`, 'must be a field name')
      if (typeof o.map !== 'object' || o.map === null || Array.isArray(o.map)) this.bad(`${at}.map`, 'must be a map of values')
    } else if ('object' in o) {
      only('object')
      const inner = o.object
      if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) this.bad(`${at}.object`, 'must name the fields')
      else for (const [k, v] of Object.entries(inner)) this.fieldSource(`${at}.object.${k}`, v, argCount)
    } else this.bad(at, 'must be one of: { arg }, { value }, { unset: true }, { now: true }, { item }, { mapItem, map }, { object }')
  }

  /** What a generated body takes and gives: the names and types the body reads, so a design that renames one is told. */
  private customBody(name: string, action: NonNullable<AppDesignType["custom_actions"]>[string]): void {
    const at = `custom_actions.${name}`
    const body = action.body!
    const n = this.d.texts?.name ?? 'article'
    const SHAPES: Record<string, { input: Record<string, [string, boolean]>; output: Record<string, string> }> = {
      text_create: { input: { title: ['string', true], markdown: ['string', true] }, output: { id: 'string' } },
      text_save: { input: { [n]: ['string', true], markdown: ['string', true], label: ['string', false] }, output: { version: 'number' } },
      text_undo: { input: { [n]: ['string', true] }, output: { version: 'number' } },
      text_versions: { input: { [n]: ['string', true] }, output: { lines: 'string' } },
      text_comments: { input: { [n]: ['string', true] }, output: { lines: 'string' } },
      text_comment: { input: { [n]: ['string', true], quote: ['string', true], text: ['string', true] }, output: { id: 'string' } },
      claim_add: { input: { [n]: ['string', true], claim: ['string', true], passage: ['string', true] }, output: { id: 'string' } },
      claim_check: { input: { [n]: ['string', true] }, output: { lines: 'string' } },
      text_suggest: { input: { [n]: ['string', true], instruction: ['string', true] }, output: { id: 'string' } },
      text_accept: { input: { [n]: ['string', true], suggestion: ['string', true] }, output: { status: 'string' } },
      text_reject: { input: { [n]: ['string', true], suggestion: ['string', true] }, output: { status: 'string' } },
      text_section_versions: { input: { [n]: ['string', true], heading: ['string', true] }, output: { lines: 'string' } },
      text_section_undo: { input: { [n]: ['string', true], heading: ['string', true] }, output: { version: 'number' } },
    }
    const shape = SHAPES[body]!
    if (!this.d.texts) this.bad(`${at}.body`, `"${body}" is written over \`texts\`: the design has none`)
    if (body.startsWith('claim_') && !this.d.claims) this.bad(`${at}.body`, `"${body}" is written over \`claims\`: the design has none`)
    if (['text_suggest', 'text_accept', 'text_reject'].includes(body) && this.d.texts && !this.d.ask_and_apply) this.bad(`${at}.body`, `"${body}" works on the suggestions of \`ask_and_apply\`: the design has none`)
    if (body === 'text_suggest' && this.d.ask_and_apply && this.d.ask_and_apply.system === undefined) this.bad(`${at}.body`, '"text_suggest" asks the model: `ask_and_apply.system` is needed')
    if (body.startsWith('text_section_') && this.d.texts && (this.d.texts.versions !== 'per_section' || !this.d.texts.sections)) this.bad(`${at}.body`, `"${body}" needs \`texts.versions: per_section\` and \`texts.sections\``)
    const props = action.input.properties as Record<string, { type: string }>
    const outs = action.output.properties as Record<string, { type: string }>
    for (const [k, [type, needed]] of Object.entries(shape.input)) {
      if (!props[k]) this.bad(`${at}.input.properties`, `"${body}" reads "${k}": add it (${type})`)
      else if (props[k]!.type !== type) this.bad(`${at}.input.properties.${k}`, `must be ${type}`)
      else if (needed && !(action.input.required ?? []).includes(k)) this.bad(`${at}.input.required`, `"${k}" is needed`)
    }
    for (const k of Object.keys(props)) if (!shape.input[k]) this.bad(`${at}.input.properties.${k}`, `"${body}" does not read "${k}"`)
    for (const [k, type] of Object.entries(shape.output)) {
      if (!outs[k]) this.bad(`${at}.output.properties`, `"${body}" gives "${k}": add it (${type})`)
      else if (outs[k]!.type !== type) this.bad(`${at}.output.properties.${k}`, `must be ${type}`)
      else if (!(action.output.required ?? []).includes(k)) this.bad(`${at}.output.required`, `"${k}" is needed`)
    }
    for (const k of Object.keys(outs)) if (!shape.output[k]) this.bad(`${at}.output.properties.${k}`, `"${body}" does not give "${k}"`)
  }


  private claims(): void {
    const c = this.d.claims
    if (!c) return
    const t = this.d.texts
    if (!t) return this.bad('claims', 'needs `texts`: the claims are a list of the text\'s metadata')
    if (!t.format.lists.includes(c.list)) this.bad('claims.list', `"${c.list}" is not a list of the metadata (texts.format.lists)`)
    const j = this.d.judges?.[c.judge]
    if (!j) return this.bad('claims.judge', `"${c.judge}" is not in judges`)
    if (j.input !== 'text') this.bad('claims.judge', `"${c.judge}" must take \`input: text\``)
    if (j.verdict.field !== undefined) this.bad('claims.judge', `"${c.judge}" must give the whole answer (no verdict.field): claims reads "${c.verdict_field}" and the reason from it`)
    const field = j.answer[c.verdict_field]
    if (!field) this.bad('claims.verdict_field', `"${c.verdict_field}" is not a field of the answer of "${c.judge}"`)
    else if (field.choices && !field.choices.includes(c.supported)) this.bad('claims.supported', `"${c.supported}" is not one of the choices of "${c.verdict_field}" (${field.choices.join(', ')})`)
    if (c.reason_field !== undefined && !j.answer[c.reason_field]) this.bad('claims.reason_field', `"${c.reason_field}" is not a field of the answer of "${c.judge}"`)
    if (!this.d.model) this.bad('claims', 'asks a model: the design needs `model`')
  }

  private readTools(): void {
    const r = this.d.texts?.read_tools
    if (!r) return
    for (const [key, name] of Object.entries(r)) {
      const at = `texts.read_tools.${key}`
      const tool = this.d.tools?.[name as string]
      if (!tool) {
        this.bad(at, `"${String(name)}" is not in tools`)
        continue
      }
      if (tool.effect !== 'read' || tool.stage) this.bad(at, `"${String(name)}" must be a read tool, not held`)
      const props = (tool.input as { properties?: Record<string, { type?: string }> }).properties ?? {}
      for (const k of key === 'sections' ? [this.d.texts?.name ?? 'article'] : [this.d.texts?.name ?? 'article', 'heading']) if (props[k]?.type !== 'string') this.bad(at, `"${String(name)}" must take "${k}" (text)`)
      if (key === 'section' && !this.d.texts!.sections) this.bad(at, 'a section is a heading of the text: `texts.sections` is needed')
    }
  }

  private workPlan(): void {
    if (this.d.work_plan && !this.d.model) this.bad('work_plan', 'a model is called: the design needs `model` with a spending cap')
  }

  private scheduledSteps(): void {
    const s = this.d.scheduled_steps
    if (!s) return
    if (!this.d.model) this.bad('scheduled_steps', 'a model may be called: the design needs `model` with a spending cap')
    if (new Set(s.steps).size !== s.steps.length) this.bad('scheduled_steps.steps', 'says a step twice')
  }

  private changes(): void {
    const c = this.d.changes
    if (!c) return
    if (!this.d.model) this.bad('changes', 'a model is called: the design needs `model` with a spending cap')
    if (Object.keys(c.fields).length === 0) this.bad('changes.fields', 'a record needs at least one field')
    if (c.fields.id) this.bad('changes.fields.id', 'the id of a record is not a field')
    if (new Set(c.operations).size !== c.operations.length) this.bad('changes.operations', 'says an operation twice')
  }

  private askAndApply(): void {
    const a = this.d.ask_and_apply
    if (!a) return
    if (!this.d.texts) this.bad('ask_and_apply', 'needs `texts`: the model proposes an edit of a text')
    if (!this.d.chat_app) this.bad('ask_and_apply', 'needs `chat_app`: the held call is answered through the chat')
    const tool = this.d.tools?.[a.tool]
    if (!tool) return this.bad('ask_and_apply.tool', `"${a.tool}" is not in tools`)
    if (tool.stage?.app === undefined) this.bad('ask_and_apply.tool', `"${a.tool}" must have \`stage: { app: ... }\`: the held call is the one this section writes`)
    const props = (tool.input as { properties?: Record<string, { type?: string }> }).properties ?? {}
    for (const k of [this.d.texts?.name ?? 'article', 'quote', 'replacement', 'reason']) if (props[k]?.type !== 'string') this.bad('ask_and_apply.tool', `"${a.tool}" must take "${k}" (text)`)
    if (!a.waits.includes('{id}')) this.bad('ask_and_apply.waits', 'must say `{id}`')
    const noun = this.d.texts?.name ?? 'article'
    if (!a.applied.includes('{id}') || !a.applied.includes(`{${noun}}`)) this.bad('ask_and_apply.applied', `must say \`{id}\` and \`{${noun}}\``)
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
    const wants = Object.entries(template.config ?? {})
    const named = (key: string): string | undefined => (typeof config[key] === 'string' ? (config[key] as string) : undefined)
    // the judgement first: a field is a field of its answer entry
    for (const [key, kind] of [...wants.filter(([, k]) => k === 'judgement'), ...wants.filter(([, k]) => k !== 'judgement')]) {
      const v = config[key]
      if (v === undefined && (template.optional ?? []).includes(key)) continue
      if (typeof v !== 'string') { this.bad(`${at}.config.${key}`, `is required: ${CONFIG_WHAT[kind]}`); continue }
      const where = `${at}.config.${key}`
      if (kind === 'folder_port') {
        if (!this.folderPort(v)) this.bad(where, `"${v}" is not a folder port`)
        else port = v
      } else if (kind === 'judgement') {
        const j = this.d.judgements?.[v]
        if (!j) this.bad(where, `"${v}" is not in judgements`)
        else judgement = j
      } else if (kind === 'setting') {
        const s = this.d.settings[v]
        if (!s) this.bad(where, `"${v}" is not a setting`)
        else if (s.type !== 'string' || s.secret) this.bad(where, `"${v}" must be a string setting that is not a secret`)
      } else if (kind === 'text') {
        if (v.trim() === '' || v.length > 200 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(v)) this.bad(where, 'must be one line of text, up to 200 characters')
      } else if (judgement) {
        const props = judgement.entry.properties as Record<string, { type: string; items?: { properties: Record<string, { type: string }> } }>
        if (kind === 'list_field') {
          if (props[v]?.type !== 'array') this.bad(where, `"${v}" is not a list in the answer entry of the judgement (lists: ${Object.keys(props).filter((k) => props[k]!.type === 'array').join(', ') || 'none'})`)
        } else {
          const listKey = wants.find(([, k]) => k === 'list_field')?.[0]
          const list = listKey === undefined ? undefined : named(listKey)
          const fields = list === undefined ? props : props[list]?.items?.properties
          if (list !== undefined && !fields) continue // the list field is already reported
          if (!fields?.[v] || fields[v]!.type === 'array') this.bad(where, `"${v}" is not a single value of ${list === undefined ? 'the answer entry' : `the elements of "${list}"`} (fields: ${Object.keys(fields ?? {}).filter((k) => fields![k]!.type !== 'array').join(', ')})`)
        }
      }
    }
    if (part.id === 'parts.report_file') this.reportFile(config, judgement, at)
    this.requiredPorts(part, template.provides, `${at}.node_id`)
    const callsModel = part.modelCalls !== '0'
    if (callsModel && !this.d.model) this.bad(`${at}.node_id`, `"${part.id}" calls a model, and the design has no \`model\` with a spending cap`)

    // inputs
    const inputSchema = asObject(op.input)
    const props = asObject(inputSchema.properties)
    const mapped = n.input_map ?? {}
    // a judgement over a mailbox lists its own items (the threads the privacy gate lets through): its items are not wired
    const overMail = part.id === 'parts.judge_batch' && judgement !== undefined && this.mailboxOf(judgement.source.port) !== undefined
    const supplied = [...(template.supplied ?? []), ...(overMail ? ['items'] : [])]
    if (part.id === 'parts.report_file' && judgement && this.mailboxOf(judgement.source.port)) this.bad(`${at}.config.judgement`, `"${config.judgement as string}" reads a mailbox: a report is written from the documents of a folder port`)
    for (const [key, ref] of Object.entries(mapped)) {
      if (!(key in props)) { this.bad(`${at}.input_map.${key}`, `"${part.id}" has no input "${key}" (inputs: ${Object.keys(props).join(', ')})`); continue }
      if (supplied.includes(key)) this.bad(`${at}.input_map.${key}`, `"${key}" comes from the design (${judgement ? 'the judgement' : 'the port'}); do not wire it`)
      const stateKey = read(ref, `input_map.${key}`)
      if (!stateKey || !stateProps[stateKey]) continue
      if (!typesAgree(stateType(stateKey), asObject(props[key]).type)) this.bad(`${at}.input_map.${key}`, `"${stateKey}" is a ${JSON.stringify(stateType(stateKey))} but "${key}" takes a ${String(asObject(props[key]).type)}`)
      if (this.taintedKeys.get(stateKey) && callsModel) this.bad(`${at}.input_map.${key}`, `"${stateKey}" holds the paths a listing skipped. They are for the person, never for a model.`)
      if ((part.id === 'parts.judge_batch' || part.id === 'parts.report_file') && key === 'items') {
        const origin = origins.get(stateKey)
        if (!origin) this.bad(`${at}.input_map.items`, `"${stateKey}" must be the documents listed by a parts.documents step: only documents reach a judgement wrapped`)
        else if (judgement && origin.port !== judgement.source.port) this.bad(`${at}.input_map.items`, `the documents come from the folder port "${origin.port}" but the judgement reads "${judgement.source.port}"`)
      }
    }
    for (const required of asArray(inputSchema.required)) {
      const key = String(required)
      if (!(key in mapped) && !supplied.includes(key)) this.bad(`${at}.input_map`, `required input "${key}" of "${part.id}" is not wired`)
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

  /** What only a report step needs: its file must not become one of the documents the judgement reads. */
  private reportFile(config: Record<string, unknown>, judgement: DesignJudgement | undefined, at: string): void {
    const fileKey = typeof config.file_setting === 'string' ? config.file_setting : undefined
    const folderKey = typeof config.folder_setting === 'string' ? config.folder_setting : undefined
    const file = fileKey ? this.d.settings[fileKey] : undefined
    if (file?.default !== undefined && !(typeof file.default === 'string' && REPORT_FILE_NAME.test(file.default) && !file.default.includes('..'))) {
      this.bad(`${at}.config.file_setting`, `the default of "${fileKey}" must be a plain file name ending in .md or .txt`)
    }
    const source = judgement ? this.folderPort(judgement.source.port) : undefined
    if (!source || !folderKey || source.root_setting !== folderKey) return
    // the report goes into the folder the judgement reads: it would be listed, and judged, on the next run
    const name = typeof file?.default === 'string' ? file.default : undefined
    const hidden = name !== undefined && (source.exclude?.includes(name) || !source.extensions.some((e) => name.toLowerCase().endsWith(e)))
    if (!hidden) {
      this.bad(`${at}.config.file_setting`, `the report is written into the folder the judgement reads ("${folderKey}"), so the next listing would find it and a model would judge it. Give "${fileKey ?? 'the file setting'}" a default that is in the \`exclude\` of the port "${judgement!.source.port}", or has an extension the port does not read`)
    }
  }

  // -- exports -----------------------------------------------------------------

  private exportRules(): void {
    const targets = this.options.exportTo ?? []
    if (targets.length === 0) return
    if (this.d.tools) this.bad('tools', 'exports do not carry a tool manifest: the tool gate belongs to the generated project. Remove `tools` to export, or use the generated project')
    const sections: [string, unknown][] = [['loops', this.d.loops], ['memory', this.d.memory], ['plans', this.d.plans], ['goals', this.d.goals], ['harness', this.d.harness], ['turn', this.d.turn], ['commands', this.d.commands], ['chat_app', this.d.chat_app], ['transcript', this.d.transcript], ['texts', this.d.texts], ['claims', this.d.claims], ['ask_and_apply', this.d.ask_and_apply], ['judges', this.d.judges], ['changes', this.d.changes], ['work_plan', this.d.work_plan], ['scheduled_steps', this.d.scheduled_steps]]
    for (const [name, value] of sections) {
      if (value !== undefined) this.bad(name, `exports do not carry \`${name}\`: ${EXPORT_REFUSAL[name]}. Remove \`${name}\` to export, or use the generated project`)
    }
    for (const [name, j] of Object.entries(this.d.judgements ?? {})) {
      for (const key of ['own_untrusted_notice', 'chunk_before_render', 'thread_view', 'junk', 'record_fields', 'normalise', 'pin'] as const) if (j[key] !== undefined) this.bad(`judgements.${name}.${key}`, 'exports do not carry this: it is for the generated project')
      for (const [k, p] of Object.entries(j.entry.properties)) if (p.type === 'object') this.bad(`judgements.${name}.entry.properties.${k}`, 'exports do not carry a nested object in an answer: use scalars and lists')
    }
    if (this.d.model?.cap === 'optional') this.bad('model.cap', 'exports always carry their spending cap setting: an optional cap is for the generated project')
    for (const [name, p] of Object.entries(this.d.ports ?? {})) if (p.kind === 'mailbox' && p.all_folders_except) this.bad(`ports.${name}.all_folders_except`, 'exports do not read mail')
    for (const [name, p] of Object.entries(this.d.ports ?? {})) if (p.kind === 'mailbox' && p.list_withheld) this.bad(`ports.${name}.list_withheld`, 'exports do not read mail')
    for (const [name, dec] of Object.entries(this.d.decisions ?? {})) {
      if (isChatOperation(dec.operation)) this.bad(`decisions.${name}`, `exports do not carry a ${dec.operation} decision: it is Chat's own held action, with a hook the app supplies`)
      if (dec.operation === 'organise' && dec.apply_without_asking) this.bad(`decisions.${name}.apply_without_asking`, 'exports do not carry features or decisions that skip approval')
      if (dec.operation === 'restore' && (dec.undo || dec.change_log)) this.bad(`decisions.${name}`, 'exports do not carry an immediate restore or an exposed change log')
    }
    if (this.d.config) this.bad('config', 'exports do not carry the typed settings table or the layer rows: they are for the generated project')
    for (const [name, s] of Object.entries(this.d.settings)) for (const field of ['env_exact', 'build_env', 'build_env_display_only', 'read_only', 'choices_error', 'hooks', 'json'] as const) if (field === 'json' ? s.type === 'json' : s[field] !== undefined) this.bad(field === 'json' ? `settings.${name}.type` : `settings.${name}.${field}`, 'exports do not carry this: it is for the generated project')
    if (this.d.features) this.bad('features', 'exports do not carry features: an exported flow has no settings of its own to switch them with. Remove `features` (and `needs_features`) to export, or use the generated project')
    // a module that a custom action's `fn` calls is copied into the export (the exporter is given its source); any other is refused
    const carried = new Set(Object.values(this.d.custom_actions ?? {}).flatMap((a) => (a.fn ? [a.fn.module] : [])))
    for (const name of Object.keys(this.d.app_modules ?? {})) if (!carried.has(name)) this.bad(`app_modules.${name}`, 'exports refuse a hand-written module that no custom action calls with `fn`: an export is made from the design alone, and would lack it')
    for (const [name, op] of Object.entries(this.d.record_ops ?? {})) if ('module' in op.fn) this.bad(`record_ops.${name}.fn`, 'exports refuse a function of a hand-written module: an export is made from the design alone, and would lack it')
    if (Object.keys(this.d.app_steps ?? {}).length) this.bad('app_steps', 'exports refuse a hand-written step: an export is made from the design alone, and would lack it')
    for (const [name, a] of Object.entries(this.d.custom_actions ?? {})) {
      if (a.fn) {
        for (const side of ['input', 'output'] as const) for (const [k, p] of Object.entries(a[side].properties as Record<string, { enum?: string[]; type: string }>)) if (p.enum && p.type !== 'string') this.bad(`custom_actions.${name}.${side}.properties.${k}`, 'an enum on a non-text property cannot be checked by an export')
        if (a.needs_features?.length) this.bad(`custom_actions.${name}.needs_features`, 'exports do not carry features')
      } else this.bad(`custom_actions.${name}`, a.body ? `exports refuse a generated body (\`${a.body}\`): it runs over the generated project's texts. Give the action an \`fn\` from an app module, or use the generated project` : 'exports refuse a hand-written action with no `fn`: an export is made from the design alone, and would lack its body. Name the function with `fn` ({ module, export }) to export it')
    }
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

/** The decisions a restore puts back: one name or several. */
const restoreTargets = (dec: { of: string | string[] }): string[] => (Array.isArray(dec.of) ? dec.of : [dec.of])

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
