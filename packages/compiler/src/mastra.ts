// Compiles a FlowSpec to a Mastra workflow.
// The golden files in packages/compiler/fixtures/golden/mastra/ hold its output for every test flow.
//
// The input is the spec as written, not as a schema would normalise it: a missing key and a key with a default are
// different things to the generated code, so the compiler reads it the way the Python did.
import { mastraMapStep, mastraNodeStep, withCodeNodes, type CodeNodesImport } from './registered-nodes.js'
import { agentHasTools, checkShape, SpecError } from './check-shape.js'
import { prepareForCodegen } from './codegen-guard.js'
import { oneLine } from './emit.js'
import { parseExpression, toJavaScript, terminationKeyword } from './expression.js'
import { acts, hasControlState } from './harness-wiring.js'
import { dumps, get, isName, lookup, replaceAll, repr, splitOnce, str, truthy } from './python.js'
import type { CompileResult, RawSpec } from './types.js'

type Node = any

export const ADAPTER_VERSION = '0.1.0'
export const MASTRA_PKG = '@mastra/core@^1.91.0'

/** A node, tool or agent id as a camelCase TypeScript identifier. Different ids can give the same one. */
export function safeId(id: string): string {
  const [first, ...rest] = id.replace(/[^\p{L}\p{N}_$]/gu, '_').split('_')
  const name = first + rest.map((p) => p.slice(0, 1).toUpperCase() + p.slice(1).toLowerCase()).join('')
  return /^\p{N}/u.test(name) ? `_${name}` : name || '_node'
}

/** The identifier of each id: `base(id)`, numbered where an earlier id already has it. */
export function uniqueNames(ids: readonly unknown[], base: (id: any) => string): (id: unknown) => string {
  const names = new Map<unknown, string>()
  const taken = new Set<string>()
  for (const id of ids) {
    if (names.has(id)) continue
    const wanted = base(id)
    let name = wanted
    for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`
    taken.add(name)
    names.set(id, name)
  }
  return (id) => names.get(id) ?? base(id)
}

// a node `create` would otherwise be declared as `createStep`, over the function that makes the steps
const stepBase = (id: string) => (safeId(id) === 'create' ? 'create_' : safeId(id))
const nodeNames = (spec: RawSpec) => uniqueNames(get<Node[]>(spec, 'nodes', []).map((n) => n.id), stepBase)
const toolNames = (spec: RawSpec) => {
  const defined = get<any>(spec, 'tools', {})
  return uniqueNames(truthy(defined) ? Object.keys(defined) : [], safeId)
}

// Backslashes first, or they would undo the escapes that follow.
const tsEscape = (s: string) => replaceAll(replaceAll(replaceAll(s, '\\', '\\\\'), '`', '\\`'), '${', '\\${')
const tsStr = (s: string) => `\`${tsEscape(s)}\``

// Flow text never reaches the code as it stands: it is written as a string literal (dumps), inside a template literal
// (tsEscape), as a property name (propertyName) or in a comment (note).

/** A property name, quoted unless it is a plain identifier. */
const propertyName = (name: string) => (isName(name) ? name : dumps(name))
const property = (object: string, name: string) => (isName(name) ? `${object}.${name}` : `${object}[${dumps(name)}]`)

/** Text for a comment: one line, and unable to close a block comment. */
const note = (value: unknown) => oneLine(str(value))

/** A numeric setting, which is written into code as it is. */
const num = (value: unknown, fallback: number) => String(typeof value === 'number' ? value : fallback)

/** A `{{key}}` / `{{$.state.key}}` prompt template as a TypeScript template literal. */
export function tsPrompt(s: string, dataVar = 'inputData'): string {
  const escaped = tsEscape(s)
  const result = escaped.replace(/\{\{([^}]+)\}\}/g, (_match, inner: string) => {
    const key = inner.trim().replace(/^\$\.state\./, '').replace(/^\$\./, '')
    const accessor = dataVar + key.split('.').map((segment) => `?.[${dumps(segment)}]`).join('')
    return `\${String(${accessor} ?? '')}`
  })
  return `\`${result}\``
}

function tsResolveStateExpr(expr: string, stateVar: string, asString: boolean): string {
  const key = expr.trim().replace(/^\$\.state\./, '')
  if (!key || key === expr) return dumps(expr)
  const accessor = `${stateVar}?.[${dumps(key)}]`
  return asString ? `String(${accessor} ?? '')` : `(${accessor} ?? null)`
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** A mapping's value as JavaScript: a `$.` path read from `root`, any other value as written. */
function jsValue(value: unknown, root: string): string {
  if (typeof value !== 'string' || !value.startsWith('$.')) return JSON.stringify(value) ?? 'null'
  const path = value === '$.state' ? '' : value.replace(/^\$\.(state\.)?/, '')
  const steps = path.match(/[^.[\]]+/g) ?? []
  return `(${root}${steps.map((s) => `?.[${/^\d+$/.test(s) ? s : dumps(s)}]`).join('')} ?? null)`
}

const stateKey = (path: unknown) => str(path).replace(/^\$\.(state\.)?/, '')

/** A transform mapping's source: a path into the state, or into what the mapping has written so far (`$.output.`). */
function mappingSource(from: string): string {
  const written = /^(\$\.output|out)\./.exec(from)
  if (written) return jsValue(`$.${from.slice(written[0].length)}`, 'out')
  return jsValue(from.replace(/^state\./, '$.state.'), 'state')
}

/**
 * The parameters a tool takes: its input_schema's properties, then anything else a tool_invoke node passes it.
 * Null for the default single `query`.
 */
function toolParams(spec: RawSpec, id: string, tool: any): { name: string; type: string; required: boolean }[] | null {
  const schema: Record<string, unknown> = isObject(tool?.input_schema) ? tool.input_schema : {}
  const properties = isObject(schema['properties']) ? schema['properties'] : {}
  const required = new Set<unknown>(Array.isArray(schema['required']) ? schema['required'] : [])
  const params = Object.entries(properties).map(([name, p]) => ({
    name,
    type: zodType(get(isObject(p) ? p : {}, 'type', 'string')),
    required: required.has(name),
  }))
  for (const node of get<Node[]>(spec, 'nodes', [])) {
    if (node.type !== 'tool_invoke' || node.tool_id !== id || !isObject(node.input_map)) continue
    for (const name of Object.keys(node.input_map)) {
      if (!params.some((p) => p.name === name)) params.push({ name, type: 'z.unknown()', required: false })
    }
  }
  const onlyQuery = params.length === 1 && params[0]!.name === 'query' && ['z.string()', 'z.string().nullable()', 'z.unknown()'].includes(params[0]!.type)
  return !params.length || onlyQuery ? null : params
}

const edgeFrom = (e: any): string => get(e, 'from', get(e, 'source', ''))
const edgeTo = (e: any): string => get(e, 'to', get(e, 'target', ''))

/**
 * A conditional edge says what a condition node after its source says, so it is compiled as one. `routes` holds the ids
 * of the nodes made for them, with the source each came from.
 */
export function conditionalEdgesAsNodes(nodes: Node[], edges: any[], warnings: string[]): { nodes: Node[]; edges: any[]; routes: Map<string, string> } {
  const routes = new Map<string, string>()
  const taken = new Set<unknown>(nodes.map((n) => n.id))
  const added: Node[] = []
  const rewritten: any[] = []
  for (const e of edges) {
    if (e.type !== 'conditional') {
      rewritten.push(e)
      continue
    }
    const from = edgeFrom(e)
    const source = nodes.find((n) => n.id === from)
    if (!source || ['condition', 'parallel_fork', 'output'].includes(source.type)) {
      warnings.push(`conditional edge from '${str(from)}' is not wired: it has to start at a step or at the input`)
      continue
    }
    let id = `after_${from}`
    for (let n = 2; taken.has(id); n++) id = `after_${from}_${n}`
    taken.add(id)
    routes.set(id, from)
    const branches = (Array.isArray(e.branches) ? e.branches : []).map((b: any) => ({ condition: b.condition, target: b.to ?? b.target }))
    added.push({ id, type: 'condition', branches, default_target: e.default_target ?? '' })
    rewritten.push({ type: 'direct', from, to: id })
  }
  return { nodes: added.length ? [...nodes, ...added] : nodes, edges: rewritten, routes }
}

/** A route that the flow's walk never came to would otherwise be dropped without a word. */
export function warnUnwiredRoutes(routes: Map<string, string>, visited: Set<unknown>, warnings: string[]): void {
  for (const [id, from] of routes) {
    if (!visited.has(id)) warnings.push(`conditional edge from '${from}' is not wired: the compiler does not reach it`)
  }
}

function buildGraph(nodes: Node[], edges: any[]) {
  const byId = new Map<string, Node>(nodes.map((n) => [n.id, n]))
  const fwd = new Map<string, string[]>()
  const bwd = new Map<string, string[]>()
  const push = (map: Map<string, string[]>, key: string, value: string) => map.set(key, [...(map.get(key) ?? []), value])
  for (const e of edges) {
    const from = edgeFrom(e)
    const to = edgeTo(e)
    if (byId.has(from) && byId.has(to)) {
      push(fwd, from, to)
      push(bwd, to, from)
    }
  }
  return { byId, fwd, bwd }
}

/** Kahn's topological sort; nodes in a cycle follow in the order they are written. */
function topoSort(nodes: Node[], edges: any[]): string[] {
  const { fwd } = buildGraph(nodes, edges)
  const inDegree = new Map<string, number>(nodes.map((n) => [n.id, 0]))
  for (const targets of fwd.values()) for (const t of targets) inDegree.set(t, (inDegree.get(t) as number) + 1)
  const queue = [...inDegree].filter(([, d]) => d === 0).map(([id]) => id)
  const order: string[] = []
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i] as string
    order.push(id)
    for (const t of fwd.get(id) ?? []) {
      inDegree.set(t, (inDegree.get(t) as number) - 1)
      if (inDegree.get(t) === 0) queue.push(t)
    }
  }
  const seen = new Set(order)
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id)
  return order
}

function findParallelGroups(nodes: Node[], edges: any[]): Map<string, string[]> {
  const fwd = new Map<string, string[]>()
  for (const e of edges) fwd.set(edgeFrom(e), [...(fwd.get(edgeFrom(e)) ?? []), edgeTo(e)])
  return new Map(nodes.filter((n) => n.type === 'parallel_fork').map((n) => [n.id, fwd.get(n.id) ?? []]))
}

const ZOD_TYPES: Record<string, string> = {
  string: 'z.string()',
  number: 'z.number()',
  integer: 'z.number().int()',
  boolean: 'z.boolean()',
  object: 'z.record(z.string(), z.unknown())',
  array: 'z.array(z.unknown())',
  null: 'z.null()',
}

/** A JSON Schema `type`, one name or a list of them, as a zod type. */
function zodType(type: unknown): string {
  const one = (name: unknown) => lookup(ZOD_TYPES, str(name)) ?? 'z.unknown()'
  if (!Array.isArray(type)) return one(type)
  const kinds = [...new Set(type.filter((t) => t !== 'null').map(one))]
  const nullable = type.includes('null')
  if (!kinds.length) return nullable ? 'z.null()' : 'z.unknown()'
  const base = kinds.length === 1 ? kinds[0]! : `z.union([${kinds.join(', ')}])`
  return nullable ? `${base}.nullable()` : base
}

function stateSchemaToZod(schema: any): string {
  if (!truthy(schema) || !truthy(schema.properties)) return 'z.object({})'
  const required = new Set<string>(get(schema, 'required', []))
  const lines = ['z.object({']
  for (const [key, definition] of Object.entries<any>(schema.properties)) {
    const type = zodType(get(definition, 'type', 'string'))
    const description = get(definition, 'description', '')
    const optional = required.has(key) ? '' : '.optional()'
    const comment = truthy(description) ? `  // ${note(description)}` : ''
    lines.push(`  ${propertyName(key)}: ${type}${optional},${comment}`)
  }
  lines.push('})')
  return lines.join('\n')
}

const HARNESS_DESCRIPTIONS: Record<string, string> = {
  gather_evidence: "collect tool output into the harness evidence store",
  apply_tool_reliability: "cap evidence reliability by tool envelope",
  update_world_model: "integrate evidence and recompute belief health",
  world_model: "snapshot current world model for canvas display",
  hypothesis_set: "generate and score hypotheses from evidence",
  control_state: "resolve control state from diagnostics",
  task_graph_node: "validate task graph and select next task",
  verification_gate: "run multi-layer verification on the result",
  recovery_node: "initialise recovery strategy state",
  evidence_store_node: "initialise evidence store and tool manifest",
  experience_store_node: "warm-start from prior experience",
  reviewer_pass: "adversarial reviewer pass and propagation queue drain",
  process_concept: "seed task graph from process concept",
}

function harnessStep(node: Node, vid: string): string {
  const ntype = node.type
  const nid = node.id
  const desc = lookup(HARNESS_DESCRIPTIONS, ntype) ?? ntype
  return `// Harness node: ${note(ntype)} — ${note(desc)}
// State-transparent: receives the full accumulated state and passes it through.
// Harness side-effects (evidence, world model, etc.) run via the fn_ref bridge.
const ${vid}Step = createStep({
  id: ${dumps(nid)},
  description: ${dumps(`Harness: ${desc}`)},
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async ({ inputData }) => {
    // Pass the full state through unchanged — harness state is maintained
    // server-side; the adapter updates it via the harness Python layer.
    return inputData ?? {}
  },
})
`
}

// ─── Routing ────────────────────────────────────────────────────────────────
// A flow with conditions is one chain of steps in dependency order. A step the taken path does not reach is swapped for
// one that passes the state on, so paths of any length can part and meet again.
const HOLDS = `const _holds = (test) => {
  try { return Boolean(test()) } catch { return false }
}
`
const ROUTING = `// ─── Routing ──────────────────────────────────────────────────────────────────
// Steps are chained in dependency order; one that the taken path does not reach only passes the state on.
${HOLDS}const _ran = (getStepResult, id) => Boolean(getStepResult({ id }))
// a condition's step returns the state it saw, which its choice is made from
const _took = (getStepResult, id, pick, target) => {
  const seen = getStepResult({ id })
  return Boolean(seen) && pick(seen) === target
}
const _passOn = (id) => createStep({
  id,
  description: "Not on the taken path",
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async ({ inputData }) => inputData ?? {},
})
// .branch() and .parallel() deliver { [step id]: output }
const _merge = (id) => createStep({
  id,
  description: "Merge the state",
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async ({ inputData }) => Object.assign({}, ...Object.values(inputData ?? {})),
})
`

/** A condition node: a step that marks where it was decided, and the function that decides. */
function routeStep(node: Node, vid: string, targets: Map<string, unknown>): string {
  const cases: string[] = []
  for (const b of get<any[]>(node, 'branches', [])) {
    const target = get<string>(b, 'target', '')
    if (targets.has(target)) cases.push(`  if (_holds(() => ${jsCondition(truthy(b.condition) ? b.condition : {})})) return ${dumps(target)}`)
  }
  const fallback = get<string>(node, 'default_target', '')
  return `const ${vid}Step = createStep({
  id: ${dumps(node.id)},
  description: ${dumps(get(node, 'label', node.id))},
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async ({ inputData }) => inputData ?? {},
})
// the first branch that holds, else the default
const _pick_${vid} = (inputData) => {
${[...cases, `  return ${dumps(targets.has(fallback) ? fallback : '')}`].join('\n')}
}
`
}

function header(spec: RawSpec): string {
  const name = str(get(spec, 'name', get(spec, 'id', 'unknown')))
  const fid = str(get(spec, 'id', 'unknown'))
  const nc = get<any[]>(spec, 'nodes', []).length
  const ec = get<any[]>(spec, 'edges', []).length
  return `/**
 * Mastra workflow generated by buildaharness-adapter v${ADAPTER_VERSION}
 * Flow   : ${note(name)}  (${note(fid)})
 * Nodes  : ${nc}  |  Edges: ${ec}
 *
 * Install: npm install ${MASTRA_PKG} ai @ai-sdk/openai zod
 * Run    : npx mastra dev
 */

import { createOpenAI } from '@ai-sdk/openai'
import { generateText, generateObject, wrapLanguageModel, defaultSettingsMiddleware } from 'ai'
import { z } from 'zod'

// Routes to Ollama (or any OpenAI-compatible endpoint) when OPENAI_BASE_URL is set.
const _openai = createOpenAI({
  baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  apiKey: process.env.OPENAI_API_KEY || 'ollama',
})
// OpenAI's own ids from gpt-5.1 on keep a temperature only with reasoning switched off; another server takes the plain
// request, whatever its model is called.
const _isOpenAI = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/').startsWith('https://api.openai.com/')
const _openaiOptions = (model) => !_isOpenAI ? { forceReasoning: false }
  : /^gpt-(5\\.\\d|[6-9])/.test(model) ? { reasoningEffort: 'none' } : {}
// chat completions, which Ollama and other compatible servers speak; the provider's default is OpenAI's Responses API
const _openaiProvider = (model) => wrapLanguageModel({
  model: _openai.chat(model),
  middleware: defaultSettingsMiddleware({ settings: { providerOptions: { openai: _openaiOptions(model) } } }),
})
`
}

/** Built-in tool bodies: tool id → the lines of its execute function. */
const BUILTIN_TOOLS: Record<string, string[]> = {
  web_search: [
    "    const q = encodeURIComponent(context.query ?? '');",
    "    const res = await fetch(`https://api.duckduckgo.com/?q=${q}&format=json&no_html=1&skip_disambig=1`);",
    "    const data = await res.json();",
    "    const hits = (data.RelatedTopics ?? []).slice(0, 5)",
    "      .map((t) => t.Text ?? t.Result ?? '').filter(Boolean);",
    "    const result = hits.length ? hits.join('\\n') : (data.AbstractText ?? 'No results found.');",
    "    return { result };",
  ],
}

function tools(spec: RawSpec): string {
  const defined = get<any>(spec, 'tools', {})
  if (!truthy(defined)) return ''
  const lines = ["// ─── Tool stubs ──────────────────────────────────────────────────────────────", '// See: https://mastra.ai/docs/tools', '']
  const toolName = toolNames(spec)
  for (const [id, tool] of Object.entries<any>(defined)) {
    const vid = toolName(id)
    const body = lookup(BUILTIN_TOOLS, id)
    // a built-in body reads context.query
    const params = body ? null : toolParams(spec, id, tool)
    const inputSchema = params
      ? `z.object({ ${params.map((p) => `${dumps(p.name)}: ${p.type}${p.required ? '' : '.optional()'}`).join(', ')} })`
      : 'z.object({ query: z.string() })'
    lines.push(
      `// tool_ref: ${note(get(tool, 'tool_ref', id))}`,
      `const ${vid}Tool = {`,
      `  id: ${dumps(id)},`,
      `  description: ${dumps(get(tool, 'description', id))},`,
      `  inputSchema: ${inputSchema},`,
      '  outputSchema: z.object({ result: z.string() }),',
      '  execute: async ({ context }) => {',
      body ? body.join('\n') : `    throw new Error(${dumps(`Implement ${id} tool`)})`,
      '  },',
      '}',
      '',
    )
  }
  return lines.join('\n')
}

/** Stores behind the adapter's memory bridge; the others are kept in the generated module. */
const BRIDGED = new Set(['postgres', 'redis'])
const backendOf = (spec: RawSpec, storeId: string): string =>
  str(get(get<any>(truthy(spec.memory_stores) ? (spec.memory_stores as object) : {}, storeId, {}), 'backend', ''))
const isLocalMemory = (spec: RawSpec, node: Node): boolean =>
  (node.type === 'memory_write' || (node.type === 'memory_read' && get<string>(node, 'retrieval_mode', 'key_value') !== 'semantic')) &&
  !BRIDGED.has(backendOf(spec, get<string>(node, 'store_id', '')))

const LOCAL_MEMORY = `// ─── Memory ─────────────────────────────────────────────────────────────────
// Kept in this module, so it lasts as long as the process. Replace for a real backend.
const _memory = new Map()
const _memoryKey = (store, key) => JSON.stringify([store, String(key)])
`

// Mastra has no harness runtime: the control state is the one the flow's own state holds.
const ACTION_GATE = `// ─── Action gate ─────────────────────────────────────────────────────────────
// While the state's control_state is BLOCKED, a step that calls a model, a tool, a store or other code does not run
// and the run fails.
const _isBlocked = (state) => state?.control_state === 'BLOCKED'
// states that are merged into one stay BLOCKED when one of them is
const _keepBlocked = (states, merged) => (states.some(_isBlocked) ? { ...merged, control_state: 'BLOCKED' } : merged)
const _checkAction = (state, nodeId) => {
  if (_isBlocked(state)) throw new Error(\`Escalation halt: blocked_state (node '\${nodeId}' was not run: the control state is BLOCKED)\`)
}
`

const PASSTHROUGH = 'z.object({}).passthrough()'
const RECORD = 'z.record(z.string(), z.unknown())'

/** A branch condition as JavaScript over a step's input. */
function jsCondition(cond: Record<string, any>): string {
  const parsed = parseExpression(String(get(cond, 'expr', 'true')))
  const read = (path: string) =>
    `inputData?.${path.replace(/^\$\.(state\.)?/, '').replace(/\./g, '?.').replace(/\[/g, '?.[')}`
  if (!parsed) return 'true'
  if (parsed.kind !== 'path') return toJavaScript(parsed, read)
  const lhs = read(parsed.text)
  const own = (name: string) => Object.prototype.hasOwnProperty.call(cond, name)
  // a path alone is compared with op and value; with neither, it is true when the value is
  if (!own('op') && !own('value')) return lhs
  const op = String(get(cond, 'op', 'eq'))
  const value = JSON.stringify(get<unknown>(cond, 'value', '')) ?? 'null'
  if (op === 'exists') return `${lhs} != null`
  if (op === 'contains') return `(${lhs} ?? '').includes(${value})`
  const sign = lookup<string>({ neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' }, op) ?? '=='
  return `${lhs} ${sign} ${value}`
}

/** fail_branch of a node: where a failure goes and how often to try first. */
function failBranch(node: Node): { target: string; attempts: string } {
  const branch = truthy(node.fail_branch) ? node.fail_branch : {}
  const retry = truthy(branch.retry) ? branch.retry : {}
  return { target: get(branch, 'target', ''), attempts: num(get(retry, 'max_attempts', 3), 3) }
}

/** One createStep(...) for a node. */
function stepForNode(node: Node, spec: RawSpec, warnings: string[], contextFrom: string[] | undefined): string {
  const ntype: string = node.type
  const nid: string = node.id
  const nodeName = nodeNames(spec)
  const vid = nodeName(nid)
  const label = get(node, 'label', nid)
  const agents = new Map<string, any>(get<any[]>(spec, 'agents', []).map((a) => [a.id, a]))
  const stateSchema = get<any>(spec, 'state_schema', {})
  const modelDefault = get(get<any>(spec, 'model_defaults', {}), 'model', 'gpt-4o')

  // the gate goes first: outside a retry that would swallow it. A join is given its branches' states by step id.
  const gated = hasControlState(get<Node[]>(spec, 'nodes', []))
  const gate = !gated || !acts(node)
    ? ''
    : ntype === 'parallel_join'
      ? `    for (const _branch of Object.values(inputData ?? {})) _checkAction(_branch, ${dumps(nid)})\n`
      : `    _checkAction(inputData, ${dumps(nid)})\n`

  const wrap = (input_schema: string, output_schema: string, body: string): string => `const ${vid}Step = createStep({
  id: ${dumps(nid)},
  description: ${dumps(label)},
  inputSchema: ${input_schema},
  outputSchema: ${output_schema},
  execute: async ({ inputData, resumeData, suspend, getStepResult, mastra }) => {
${gate}${body}
  },
})
`

  if (ntype === 'llm_call') {
    const sys_p = get(node, 'system_prompt', 'You are a helpful assistant.')
    const prompt = get<string>(node, 'prompt_template', '{{$.state.input}}')
    const out_key = str(get(node, 'output_key', 'result'))
    const model = get(node, 'model', modelDefault)
    const params = truthy(node.model_params) ? node.model_params : {}
    const max_tok = num(get(params, 'max_tokens', 512), 512)
    const temp = num(get(params, 'temperature', 0.7), 0.7)
    const { target: fb_target, attempts: fb_retry } = failBranch(node)
    const state_merge = '    const _state = { ...inputData }'
    const core_body = truthy(node.structured_output)
      ? `${state_merge}
    const { object } = await generateObject({
      model: _openaiProvider(${dumps(model)}),
      system: ${dumps(sys_p)},
      prompt: ${tsPrompt(prompt, '_state')},
      schema: z.object({ ${propertyName(out_key)}: z.unknown() }),
      temperature: ${temp},
      maxOutputTokens: ${max_tok},
    })
    return { ..._state, ${propertyName(out_key)}: ${property('object', out_key)} }`
      : `${state_merge}
    const { text } = await generateText({
      model: _openaiProvider(${dumps(model)}),
      system: ${dumps(sys_p)},
      prompt: ${tsPrompt(prompt, '_state')},
      temperature: ${temp},
      maxOutputTokens: ${max_tok},
    })
    return { ..._state, ${propertyName(out_key)}: text }`
    const indented = core_body.trim().split('\n').map((line) => `        ${line}`).join('\n')
    const body = truthy(fb_target) ? `    // fail_branch: on error route to '${note(fb_target)}' (max_attempts=${fb_retry})
    for (let _attempt = 0; _attempt < ${fb_retry}; _attempt++) {
      try {
${indented}
      } catch (err) {
        if (_attempt === ${fb_retry} - 1) {
          // All retries exhausted — the workflow engine should route to '${note(fb_target)}'
          throw Object.assign(new Error(String(err)), { failTarget: ${dumps(fb_target)} })
        }
      }
    }
    throw new Error('Unreachable')` : core_body
    const input = truthy(stateSchema) ? `${stateSchemaToZod(stateSchema)}.passthrough()` : PASSTHROUGH
    return wrap(input, RECORD, body)
  }

  if (ntype === 'tool_invoke') {
    const tool_id = str(get(node, 'tool_id', ''))
    const tool_var = tool_id ? `${toolNames(spec)(tool_id)}Tool` : 'undefined'
    const { target: fb_target, attempts: fb_retry } = failBranch(node)
    // input_map: parameter → state path. Without one the tool gets the whole state.
    const context = isObject(node.input_map) && truthy(node.input_map)
      ? `{ ${Object.entries(node.input_map).map(([name, from]) => `${dumps(name)}: ${jsValue(from, '_state')}`).join(', ')} }`
      : '_state'
    // output_map: field of the tool's output → state key. `result` also names the whole output.
    const field = (name: string) => `result?.[${dumps(name)}] ?? ${name === 'result' ? 'result' : 'null'}`
    const returned = isObject(node.output_map) && truthy(node.output_map)
      ? `{ ..._state, ${Object.entries(node.output_map).map(([name, to]) => `[${dumps(stateKey(to))}]: ${field(name)}`).join(', ')} }`
      : '{ ..._state, result: result }'
    const merge = '    const _state = { ...inputData }'
    const body = truthy(fb_target) ? `    // Invoke tool '${note(tool_id)}' with fail_branch → '${note(fb_target)}' (max_attempts=${fb_retry})
${merge}
    for (let _attempt = 0; _attempt < ${fb_retry}; _attempt++) {
      try {
        const result = await ${tool_var}.execute({ context: ${context} })
        return ${returned}
      } catch (err) {
        if (_attempt === ${fb_retry} - 1) {
          throw Object.assign(new Error(String(err)), { failTarget: ${dumps(fb_target)} })
        }
      }
    }
    throw new Error('Unreachable')` : `    // Invoke tool '${note(tool_id)}'
${merge}
    const result = await ${tool_var}.execute({ context: ${context} })
    return ${returned}`
    return wrap(PASSTHROUGH, RECORD, body)
  }

  if (ntype === 'map_nodes') {
    return wrap(PASSTHROUGH, RECORD, mastraMapStep(node as Record<string, any>, (path) => jsValue(path, 'state'), ({ system, user, maxTokens, temperature }) => [
      'const { text } = await generateText({',
      `  model: _openaiProvider(${dumps(modelDefault)}),`,
      `  system: ${dumps(system)},`,
      `  prompt: ${user},`,
      `  temperature: ${temperature},`,
      `  maxOutputTokens: ${maxTokens},`,
      '})',
    ]))
  }

  if (ntype === 'registered_node') {
    return wrap(PASSTHROUGH, RECORD, mastraNodeStep(node as Record<string, any>, (path) => jsValue(path, 'state')))
  }

  if (ntype === 'transform') {
    const mode = get<string>(node, 'mode', 'mapping')
    const fn_ref = get<string>(node, 'fn_ref', '')
    const mapping = get<any[]>(node, 'mapping', [])
    let body: string
    if (mode === 'fn_ref' && truthy(fn_ref)) {
      // Python fn_refs cannot be imported in the Mastra runner: pure ones are written inline, the others go to the
      // adapter's /run/fn_ref endpoint.
      if (fn_ref === 'rag_utils:format_chunks') body = `    // fn_ref: rag_utils:format_chunks (inlined — no Python state needed)
    const state = inputData ?? {}
    const chunks = Array.isArray(state.retrieved_chunks) ? state.retrieved_chunks : []
    const parts = chunks.map((chunk, i) => {
      if (typeof chunk === 'string') return \`[\${i + 1}]\\n\${chunk.trim()}\`
      const text = String(chunk.text ?? chunk.page_content ?? chunk.content ?? '').trim()
      const src = String(chunk.source ?? (chunk.metadata && chunk.metadata.source) ?? '')
      const header = src ? \`[\${i + 1}] \${src}\` : \`[\${i + 1}]\`
      return \`\${header}\\n\${text}\`
    })
    return { ...state, formatted_context: parts.join('\\n\\n') }`
      else if (fn_ref.includes(':')) {
        const [mod_name, fn_name] = splitOnce(fn_ref, ':')
        body = `    // fn_ref: ${note(fn_ref)} → Python adapter bridge
    // Every step passes the whole state on, so the Python function sees all of it.
    const _state = { ...inputData }
    const _adapterUrl = process.env.ADAPTER_URL ?? 'http://adapter:8000'
    const _resp = await fetch(\`\${_adapterUrl}/run/fn_ref\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Key': process.env.BRIDGE_API_KEY ?? '' },
      body: JSON.stringify({ module: ${dumps(mod_name)}, function: ${dumps(fn_name)}, state: _state }),
    })
    if (!_resp.ok) {
      const _err = await _resp.text()
      throw new Error(\`fn_ref ${tsEscape(str(fn_ref))} failed (\${_resp.status}): \${_err}\`)
    }
    const _delta = await _resp.json()
    // Spread full accumulated state + delta so downstream steps see all fields.
    return { ..._state, ..._delta }`
      } else body = `    // fn_ref: ${note(fn_ref)} (bare module — not callable via bridge)
    // TODO: implement ${note(fn_ref)} or add it to the bridge allowlist
    return inputData ?? {}`
    } else {
      const lines = ['    const state = inputData ?? {}', '    const out = {}']
      for (const m of mapping) {
        const to = get<string>(m, 'to', '')
        const key = to.includes('.') ? (to.split('.').pop() as string) : to
        lines.push(`    out[${dumps(key)}] = ${mappingSource(str(get(m, 'from', '')))}`)
      }
      lines.push('    return { ...state, ...out }')
      body = lines.join('\n')
    }
    return wrap(PASSTHROUGH, RECORD, body)
  }

  if (ntype === 'hitl_breakpoint') {
    const prompt = get(node, 'prompt', 'Please review and provide input.')
    const out_key = str(get(node, 'output_key', 'reviewerOutcome'))
    const resume = get<any>(node, 'resume_schema', {})
    const timeout_s = note(get(node, 'timeout_seconds', 86400))
    const zod_resume = truthy(resume) ? stateSchemaToZod(resume) : 'z.object({ decision: z.string() })'
    const resume_fields = truthy(resume) ? Object.keys(truthy(resume.properties) ? resume.properties : {}) : []
    return wrap(PASSTHROUGH, RECORD, `    // Suspend workflow and wait for human input
    // timeout_seconds: ${timeout_s}
    // In Mastra, suspend() signals a pause; the step is re-invoked on
    // resume with resumeData set — so we check resumeData first.
    if (resumeData !== undefined && resumeData !== null) {
      return { ...inputData, [${dumps(out_key)}]: resumeData }
    }
    await suspend({
      prompt: ${dumps(prompt)},
      schema: ${zod_resume},
      resume_schema_fields: ${dumps(resume_fields)},
    })
    return { ...inputData, [${dumps(out_key)}]: null }`)
  }

  if (ntype === 'memory_read') {
    const store_id = get<string>(node, 'store_id', '')
    const mode = get<string>(node, 'retrieval_mode', 'key_value')
    const query_exp = get<string>(node, 'query_expr', '')
    const top_k = num(get(node, 'top_k', 5), 5)
    const score = get<number>(node, 'min_score', 0)
    // Python's default is the float 0.0
    const min_sc = score ? num(score, 0) : '0.0'
    const out_key = str(get(node, 'output_key', 'retrieved'))
    const store = get<any>(truthy(spec.memory_stores) ? (spec.memory_stores as object) : {}, store_id, {})
    const backend = str(get(store, 'backend', ''))
    const emb_model = get(store, 'embedding_model', 'nomic-embed-text')
    let body: string
    if (mode === 'semantic' && backend === 'qdrant') body = `    // memory_read: semantic retrieval from Qdrant store '${note(store_id)}'
    const _state   = { ...inputData }
    const _question = String(_state.question ?? _state[Object.keys(_state)[0]] ?? '')
    // Embed via LiteLLM (EMBED_BASE_URL) so the call appears in Langfuse
    const _embBase = process.env.EMBED_BASE_URL || process.env.OPENAI_BASE_URL || 'http://localhost:11434/v1'
    const _embResp = await fetch(\`\${_embBase}/embeddings\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 'Authorization': \`Bearer \${process.env.OPENAI_API_KEY || 'ollama'}\` },
      body: JSON.stringify({ model: ${dumps(emb_model)}, input: _question }),
    })
    const _embData = await _embResp.json()
    const _vector  = _embData?.data?.[0]?.embedding
    if (!_vector) throw new Error('Embedding failed: ' + JSON.stringify(_embData))
    // Search Qdrant
    const _qdrantUrl = process.env.QDRANT_URL || 'http://localhost:6333'
    const _srchResp  = await fetch(
      \`\${_qdrantUrl}/collections/${tsEscape(str(store_id))}/points/search\`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify({ vector: _vector, limit: ${top_k},
                                score_threshold: ${min_sc}, with_payload: true }) },
    )
    const _srchData = await _srchResp.json()
    const _found = (_srchData?.result || []).map((h) => ({
      text: h.payload?.text || '', source: h.payload?.source || '', score: h.score,
    }))
    return { ..._state, ${propertyName(out_key)}: _found }`
    else if (backend === 'postgres' || backend === 'redis') {
      const backend2 = backend
      const key_access = tsResolveStateExpr(query_exp, '_state', true)
      body = `    // memory_read: store='${note(store_id)}', backend='${backend2}' → Python adapter bridge
    const _state = { ...inputData }
    const _key = ${key_access}
    const _adapterUrl = process.env.ADAPTER_URL ?? 'http://adapter:8000'
    const _resp = await fetch(\`\${_adapterUrl}/run/memory_read\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Key': process.env.BRIDGE_API_KEY ?? '',
                 'X-Memory-Scope': globalThis.__bahMemoryScope ?? process.env.BUILDAHARNESS_MEMORY_NAMESPACE ?? '' },
      body: JSON.stringify({ store_id: ${dumps(store_id)}, key: _key }),
    })
    if (!_resp.ok) {
      const _err = await _resp.text()
      throw new Error(\`memory_read ${tsEscape(str(store_id))} failed (\${_resp.status}): \${_err}\`)
    }
    const _data = await _resp.json()
    const _readResult = (_data?.value !== undefined) ? _data.value : null
    return { ..._state, ${propertyName(out_key)}: _readResult }`
    } else if (mode !== 'semantic') body = `    // memory_read: key-value from store '${note(store_id)}'
    const _state = { ...inputData }
    const _key = ${jsValue(get(node, 'key_expr', ''), '_state')}
    // a key nothing wrote to keeps a value the state already has
    const _value = _memory.get(_memoryKey(${dumps(store_id)}, _key)) ?? _state[${dumps(out_key)}] ?? null
    return { ..._state, [${dumps(out_key)}]: _value }`
    else body = `    // memory_read: store='${note(store_id)}', mode='${note(mode)}'
    const _state = { ...inputData }
    const memory = mastra?.memory
    let _found = null
    if (memory) {
      const query = ${tsStr(query_exp)} // resolves query_expr
      _found = await memory.query({ query, topK: ${top_k} })
    }
    return { ..._state, ${propertyName(out_key)}: _found }`
    return wrap(PASSTHROUGH, RECORD, body)
  }

  if (ntype === 'memory_write') {
    const store_id = get<string>(node, 'store_id', '')
    const key_expr = get<string>(node, 'key_expr', '')
    const val_expr = get<string>(node, 'value_expr', '')
    const write_mode = str(get(node, 'write_mode', 'upsert'))
    const tier = str(get(node, 'tier', 'short'))
    const store = get<any>(truthy(spec.memory_stores) ? (spec.memory_stores as object) : {}, store_id, {})
    const backend = str(get(store, 'backend', ''))
    let body: string
    if (backend === 'postgres' || backend === 'redis') {
      const key_access = tsResolveStateExpr(key_expr, '_state', true)
      const val_access = tsResolveStateExpr(val_expr, '_state', false)
      body = `    // memory_write: store='${note(store_id)}', backend='${note(backend)}' → Python adapter bridge
    const _state = { ...inputData }
    const _key = ${key_access}
    const _value = ${val_access}
    const _adapterUrl = process.env.ADAPTER_URL ?? 'http://adapter:8000'
    const _resp = await fetch(\`\${_adapterUrl}/run/memory_write\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Key': process.env.BRIDGE_API_KEY ?? '',
                 'X-Memory-Scope': globalThis.__bahMemoryScope ?? process.env.BUILDAHARNESS_MEMORY_NAMESPACE ?? '' },
      body: JSON.stringify({ store_id: ${dumps(store_id)}, key: _key, value: _value }),
    })
    if (!_resp.ok) {
      const _err = await _resp.text()
      throw new Error(\`memory_write ${tsEscape(str(store_id))} failed (\${_resp.status}): \${_err}\`)
    }
    return { ..._state, written: true }`
    } else {
      if (!['', 'in_memory'].includes(backend)) warnings.push(`memory_write '${nid}': backend '${backend}' is not wired; the value is kept in memory only`)
      body = `    // memory_write: store='${note(store_id)}', tier='${note(tier)}', mode='${note(write_mode)}'
    const _state = { ...inputData }
    const _key = ${jsValue(key_expr, '_state')}
    const _value = ${jsValue(val_expr, '_state')}
    _memory.set(_memoryKey(${dumps(store_id)}, _key), _value)
    return { ..._state, written: true }`
    }
    return wrap(PASSTHROUGH, RECORD, body)
  }

  if (ntype === 'agent_role') {
    const cfg = get<any>(node, 'config', {})
    const agent_ref = str(get(cfg, 'agent_ref', ''))
    const task_desc = get<string>(cfg, 'task_description', 'Complete the task.')
    const expected = get(cfg, 'expected_output', '')
    const out_field = str(get(cfg, 'output_field', 'result'))
    const mem_acc = str(get(cfg, 'memory_access', 'isolated'))
    const agent = agents.get(agent_ref) ?? {}
    const model = get(agent, 'model', modelDefault)
    const role = `You are a ${str(get(agent, 'role', 'specialist'))}. ${str(get(agent, 'goal', ''))}`
    const asks = get<string>(cfg, 'tool_approval', 'auto') === 'human'
    if (asks && agentHasTools(spec, cfg)) throw new SpecError(`agent_role '${nid}': tool_approval=human cannot be exported to Mastra, which would not ask before a tool call`)
    const hitl_comment = asks ? '    // tool_approval=human — consider adding a suspend() gate before tool calls\n' : ''

    // context_from: the prior steps' outputs are appended to the system prompt
    const context: string[] = []
    let system_expr = dumps(role)
    if (contextFrom?.length) {
      context.push('    const _ctxParts = []')
      for (const id of new Set(contextFrom)) {
        const v = `_ctx${nodeName(id)}`
        context.push(`    const ${v} = getStepResult({ id: ${dumps(id)} })`)
        context.push(`    if (${v}) _ctxParts.push(Object.entries(${v}).map(([k, v]) => \`\${k}: \${String(v)}\`).join('\\n'))`)
      }
      context.push("    const _ctxStr = _ctxParts.length > 0 ? `\\n\\nContext from prior steps:\\n${_ctxParts.join('\\n\\n')}` : ''")
      system_expr = `\`${tsEscape(role)}\${_ctxStr}\``
    }
    const ctx_block = context.length ? `\n${context.join('\n')}` : ''
    return wrap(PASSTHROUGH, RECORD, `${hitl_comment}    // agent_role → agent_ref='${note(agent_ref)}', memory_access='${note(mem_acc)}'${ctx_block}
    const _state = { ...inputData }
    const agentModel = _openaiProvider(${dumps(model)})
    const { text } = await generateText({
      model: agentModel,
      system: ${system_expr},
      prompt: ${tsPrompt(task_desc, '_state')},
      maxOutputTokens: 2048,
    })
    // expected_output: ${dumps(expected)}
    return { ..._state, ${propertyName(out_field)}: text }`)
  }

  if (ntype === 'agent_debate') {
    const cfg = get<any>(node, 'config', {})
    const a_refs = get<string[]>(cfg, 'agents', [])
    const max_rounds = num(get(cfg, 'max_rounds', 10), 10)
    const out_field = str(get(cfg, 'output_field', 'debateTranscript'))
    const term_cond = get<string>(truthy(cfg.termination_condition) ? cfg.termination_condition : {}, 'expr', '')
    const agentName = uniqueNames(a_refs, safeId)
    const members = a_refs.map((ref) => ({
      ref,
      model: get(agents.get(ref) ?? {}, 'model', modelDefault),
      role: get(agents.get(ref) ?? {}, 'role', ref),
    }))
    // an agent listed twice is declared once
    const declared = [...new Map(members.map((m) => [m.ref, m])).values()]
    const agent_inits = declared.map((m) => `    const ${agentName(m.ref)}Model = _openaiProvider(${dumps(m.model)}) // ${note(m.role)}`).join('\n')
    warnings.push(`agent_debate '${nid}': multi-agent loop synthesised — consider using Mastra's Agent API with custom turn management for production`)
    const keyword = term_cond.includes(' contains ') ? terminationKeyword(term_cond) : 'VERDICT'
    const _break_cond = term_cond ? `if (lastMessage.includes(${dumps(keyword)})) break` : ''
    const termination = term_cond ? dumps(term_cond) : 'max_rounds reached'
    const model_map = declared.map((m) => `      [${dumps(`${agentName(m.ref)}Model`)}]: ${agentName(m.ref)}Model,`).join('\n')
    const speakers = members.map((m) => `        [${dumps(`${agentName(m.ref)}Model`)}, ${dumps(m.role)}],`).join('\n')
    return wrap(PASSTHROUGH, RECORD, `    // agent_debate: ${max_rounds} rounds, agents: ${note(repr(a_refs))}
    // termination: ${termination}
${agent_inits}
    const transcript = []
    let lastMessage = inputData?.proposition ?? ''
    // Model map avoids eval() — keys match the const names emitted above.
    const _modelMap = {
${model_map}
    }
    for (let round = 0; round < ${max_rounds}; round++) {
      for (const [modelId, role] of [
${speakers}
      ]) {
        const { text } = await generateText({
          model: _modelMap[modelId],  // explicit map — no eval()
          system: \`You are \${role}. Respond to the discussion.\`,
          prompt: lastMessage,
        })
        transcript.push(\`[\${role}]: \${text}\`)
        lastMessage = text
        ${_break_cond}
      }
    }
    return { ...inputData, [${dumps(out_field)}]: transcript.join("\\n") }`)
  }

  if (ntype === 'subgraph') {
    const flow_ref = str(get(node, 'flow_ref', ''))
    warnings.push(`subgraph '${nid}': import and invoke '${flow_ref}' workflow manually`)
    return wrap(PASSTHROUGH, RECORD, `    // subgraph: flow_ref='${note(flow_ref)}'
    // Import the compiled workflow and trigger it:
    // const { ${safeId(flow_ref)}Workflow } = await import('${note(flow_ref)}')
    // const run = ${safeId(flow_ref)}Workflow.createRun()
    // const result = await run.start({ inputData })
    throw new Error(${JSON.stringify(`Subgraph ${flow_ref} not yet wired — see comment above`)})`)
  }

  if (lookup(HARNESS_DESCRIPTIONS, ntype) !== undefined) return harnessStep(node, vid)

  if (ntype === 'parallel_join') {
    // the branches' results arrive keyed by step id (.parallel())
    const reducer = get<string>(node, 'join_reducer', 'merge')
    const _join_fn_ref = get<string>(node, 'join_fn_ref', '')
    let body: string
    if (reducer === 'fn_ref' && truthy(_join_fn_ref) && _join_fn_ref.includes(':')) {
      const [_mod_name, _fn_name] = splitOnce(_join_fn_ref, ':')
      body = `    // parallel_join with join_fn_ref: ${note(_join_fn_ref)} → Python adapter bridge
    // Mastra's .parallel() delivers { [stepId]: stepOutput } — flatten values first,
    // so Python functions receive a single-level state dict.
    const _rawIn = inputData ?? {}
    const _flatIn = Object.values(_rawIn)
      .filter(v => v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v))
      .reduce((acc, v) => ({ ...acc, ...v }), {})
    const _state = { ..._flatIn }
    const _adapterUrl = process.env.ADAPTER_URL ?? 'http://adapter:8000'
    const _resp = await fetch(\`\${_adapterUrl}/run/fn_ref\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Key': process.env.BRIDGE_API_KEY ?? '' },
      body: JSON.stringify({ module: ${dumps(_mod_name)}, function: ${dumps(_fn_name)}, state: _state }),
    })
    if (!_resp.ok) {
      const _err = await _resp.text()
      throw new Error(\`join_fn_ref ${tsEscape(str(_join_fn_ref))} failed (\${_resp.status}): \${_err}\`)
    }
    const _result = await _resp.json()
    return { ..._state, ..._result }`
    } else body = `    // parallel_join: Mastra's .parallel() delivers { [stepId]: stepOutput } — flatten all
    // step outputs so downstream steps see a single-level state dict (no step-ID wrapper).
    const _raw = inputData ?? {}
    const _flat = Object.values(_raw)
      .filter(v => v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v))
      .reduce((acc, v) => ({ ...acc, ...v }), {})
    return ${gated ? '_keepBlocked(Object.values(_raw), { ..._flat })' : '{ ..._flat }'}`
    return wrap(RECORD, RECORD, body)
  }

  warnings.push(`Node type '${ntype}' ('${nid}'): stub step emitted`)
  return wrap(PASSTHROUGH, RECORD, `    // TODO: implement ${note(ntype)} step\n    return inputData ?? {}`)
}

/** The workflow's first lines, up to where the steps are chained on. */
function workflowHead(spec: RawSpec): string[] {
  const name = get(spec, 'name', get(spec, 'id', 'workflow'))
  const state = get<any>(spec, 'state_schema', undefined)
  // passthrough: the workflow validates its input, and must not drop the keys the schema does not name
  const trigger = truthy(state) ? `${stateSchemaToZod(state)}.passthrough()` : PASSTHROUGH
  const variable = `${safeId(str(get(spec, 'id', 'workflow')))}Workflow`
  return [
    '',
    "// ─── Workflow ─────────────────────────────────────────────────────────────────",
    '',
    `export const ${variable} = createWorkflow({`,
    `  id: ${dumps(name)},`,
    `  inputSchema: ${trigger},`,
    `  outputSchema: ${RECORD},`,
    '})',
    '',
    variable,
  ]
}

/** Which join each fork leads to. */
function joinsOfForks(nodes: Node[], bwd: Map<string, string[]>, parallel: Map<string, string[]>): Map<string, string> {
  const forkToJoin = new Map<string, string>()
  const joins = nodes.filter((n) => n.type === 'parallel_join').map((n) => n.id as string)
  for (const [fork, branches] of parallel) {
    const join = joins.find((j) => (bwd.get(j) ?? []).some((p) => branches.includes(p) || p === fork))
    if (join) forkToJoin.set(fork, join)
  }
  return forkToJoin
}

const endlessLoop = (from: string, to: string) =>
  `edge '${from}' -> '${to}' goes back to an earlier step and is not followed: no condition could end the loop`

/**
 * The workflow builder chain of a flow without conditions: .then() for a sequence, .parallel() for a fork.
 */
function plainChain(spec: RawSpec, warnings: string[], routes: Map<string, string>): string {
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<any[]>(spec, 'edges', [])
  const graph = buildGraph(nodes, edges)
  const lines = workflowHead(spec)

  const input = nodes.find((n) => n.type === 'input')
  if (!input) {
    lines.push('  // No input node found — chain manually', '  .commit()')
    return lines.join('\n')
  }

  const nodeName = nodeNames(spec)
  const visited = new Set<string>()
  const parallel = findParallelGroups(nodes, edges)
  const forkToJoin = joinsOfForks(nodes, graph.bwd, parallel)
  const next = (id: string): string | undefined => graph.fwd.get(id)?.[0]

  function walk(nid: string): void {
    if (visited.has(nid)) return
    const node = graph.byId.get(nid)
    if (!node) return
    const ntype: string = node.type
    const vid = nodeName(nid)
    const follow = (id: string | undefined) => { if (id !== undefined) walk(id) }

    if (ntype === 'input' || ntype === 'annotation') {
      visited.add(nid)
      follow(next(nid))
      return
    }
    if (ntype === 'output') {
      visited.add(nid)
      lines.push('  // output node — workflow ends here')
      return
    }
    if (ntype === 'parallel_fork') {
      visited.add(nid)
      const branches = parallel.get(nid) ?? []
      // only the first step of each branch is written: a longer branch would lose its other steps, approval ones included
      for (const b of branches) {
        const after = next(b)
        if (after !== undefined && after !== forkToJoin.get(nid)) throw new SpecError(`parallel_fork '${nid}': the branch starting at '${b}' has more than one step, which the Mastra export cannot carry`)
      }
      lines.push(`  .parallel([${branches.map((b) => `${nodeName(b)}Step`).join(', ')}])`)
      for (const b of branches) visited.add(b)
      const join = forkToJoin.get(nid)
      if (join) walk(join)
      return
    }
    visited.add(nid)
    lines.push(`  .then(${vid}Step)`)
    follow(next(nid))
  }

  const first = next(input.id)
  if (first !== undefined) walk(first)
  // there is no condition here, so no loop could end
  const open = new Set<string>()
  const searched = new Set<string>()
  const search = (id: string): void => {
    searched.add(id)
    open.add(id)
    for (const to of graph.fwd.get(id) ?? []) {
      if (open.has(to)) warnings.push(endlessLoop(id, to))
      else if (!searched.has(to)) search(to)
    }
    open.delete(id)
  }
  search(input.id)
  warnUnwiredRoutes(routes, visited, warnings)
  lines.push('  .commit()')
  return lines.join('\n')
}

const NO_STEP = new Set(['input', 'output', 'annotation', 'parallel_fork', 'condition'])

// ─── Loops ──────────────────────────────────────────────────────────────────
// as the Microsoft export and LangGraph's default recursion limit: a loop that never leaves is stopped
const MAX_RUNS_OF_A_STEP = 25

const LOOP_RUNNER = `// What a run has come to is kept here by run id, not handed from pass to pass: Mastra gives a step that resumes the
// input the loop began with, and gives the answer to the later passes too.
const _runs = new Map()
const _flowStep = createStep({
  id: "_flow",
  description: "Run the next step of the flow",
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async (ctx) => {
    const run = _runs.get(ctx.runId) ??
      { state: ctx.inputData ?? {}, due: new Set(_entry), counts: new Map(), results: new Map(), paused: null }
    _runs.set(ctx.runId, run)
    const resumed = run.paused !== null
    const current = resumed ? run.paused : _flow.find((entry) => run.due.has(entry.id))
    run.paused = null
    // the first steps of a fork's branches run side by side
    const batch = current.fork ? _flow.filter((entry) => entry.fork === current.fork && run.due.has(entry.id)) : [current]
    for (const entry of resumed ? [] : batch) {
      const count = (run.counts.get(entry.id) ?? 0) + 1
      if (count > _MAX_RUNS_OF_A_STEP) {
        _runs.delete(ctx.runId)
        throw new Error(\`step \${entry.id} ran \${_MAX_RUNS_OF_A_STEP} times: the flow loops without end\`)
      }
      run.counts.set(entry.id, count)
    }
    let paused = false
    const before = run.state
    const outputs = await Promise.all(batch.map((entry) => entry.step.execute({
      ...ctx,
      // a join takes the results of branches, keyed by name
      inputData: entry.join ? { state: before } : before,
      resumeData: resumed ? ctx.resumeData : undefined,
      getStepResult: (step) => run.results.get(step.id) ?? null,
      suspend: async (payload) => {
        paused = true
        await ctx.suspend({ ...payload, node_id: entry.id })
      },
    })))
    if (paused) {
      run.paused = current
      return run.state
    }
    // every step returns the whole state: of steps run side by side, what each of them changed is kept
    run.state = batch.length === 1 ? outputs[0] ?? {} : outputs.reduce((state, output) => ({
      ...state,
      ...Object.fromEntries(Object.entries(output ?? {}).filter(([name, value]) => before[name] !== value)),
    }), before)
    batch.forEach((entry, i) => {
      run.due.delete(entry.id)
      run.results.set(entry.id, outputs[i] ?? {})
    })
    for (const entry of batch) for (const id of entry.next(run.state)) run.due.add(id)
    if (run.due.size === 0) _runs.delete(ctx.runId)
    return run.state
  },
})
`

/** `via` is the condition whose choice the link is; any other link is taken when its source ran. */
interface Link {
  from: string
  to: string
  via?: boolean
}

/**
 * A flow that goes back to earlier steps: one workflow step runs one step of the flow, and .dowhile() repeats it while
 * a step is due. Of the due steps, the one earliest in the flow goes next.
 */
function loopedChain(spec: RawSpec, byId: Map<string, Node>, links: Map<string, Link[]>, order: string[]): [string, string] {
  const nodeName = nodeNames(spec)
  const typeOf = (id: string): string => byId.get(id).type
  const isStep = (id: string) => typeOf(id) === 'condition' || !NO_STEP.has(typeOf(id))
  /** The steps a link to `id` makes due: an output ends the path, a fork or a note passes it on. */
  const stepsAt = (id: string, passed = new Set<string>()): string[] => {
    if (isStep(id)) return [id]
    if (typeOf(id) === 'output' || passed.has(id)) return []
    passed.add(id)
    return (links.get(id) ?? []).flatMap((link) => stepsAt(link.to, passed))
  }
  const list = (ids: string[]) => dumps([...new Set(ids)])

  const definitions = [
    '// ─── Loops ────────────────────────────────────────────────────────────────────\n// This flow goes back to earlier steps, so the workflow is one step repeated by .dowhile(): each pass runs one step.\n',
    HOLDS,
  ]
  const entries: string[] = []
  // step → the fork whose branch it starts; a step that can pause or choose runs alone
  const forkOf = new Map<string, string>()
  for (const fork of order.filter((id) => typeOf(id) === 'parallel_fork')) {
    for (const link of links.get(fork) ?? []) {
      if (isStep(link.to) && !['condition', 'hitl_breakpoint', 'parallel_join'].includes(typeOf(link.to))) forkOf.set(link.to, fork)
    }
  }
  for (const nid of order) {
    if (!isStep(nid)) continue
    const node = byId.get(nid)
    const vid = nodeName(nid)
    const out = links.get(nid) ?? []
    const always = out.filter((l) => !l.via).flatMap((l) => stepsAt(l.to))
    let next = `() => ${list(always)}`
    if (node.type === 'condition') {
      const targets = out.filter((l) => l.via).map((l) => l.to)
      definitions.push(routeStep(node, vid, new Map(targets.map((t) => [t, true]))))
      const choices = targets.map((t) => `[${dumps(t)}, ${list(stepsAt(t))}]`).join(', ')
      const chosen = `new Map([${choices}]).get(_pick_${vid}(state)) ?? []`
      next = `(state) => ${always.length ? `[...(${chosen}), ...${list(always)}]` : chosen}`
    }
    const fork = forkOf.get(nid)
    const kind = node.type === 'parallel_join' ? 'join: true, ' : fork === undefined ? '' : `fork: ${dumps(fork)}, `
    entries.push(`  { id: ${dumps(nid)}, step: ${vid}Step, ${kind}next: ${next} },`)
  }
  definitions.push(
    `const _MAX_RUNS_OF_A_STEP = ${MAX_RUNS_OF_A_STEP}\n// the steps in dependency order; next() names the ones a step makes due\nconst _flow = [\n${entries.join('\n')}\n]\nconst _entry = ${list(stepsAt(order[0] as string))}\n`,
    LOOP_RUNNER,
  )
  const chain = [...workflowHead(spec), '  .dowhile(_flowStep, async ({ runId }) => _runs.has(runId))', '  .commit()']
  return [definitions.join('\n'), chain.join('\n')]
}

/**
 * The workflow builder chain of a flow with conditions. Returns the definitions it needs (emitted before the chain) and
 * the chain itself.
 */
function routedChain(spec: RawSpec, warnings: string[], routes: Map<string, string>): [string, string] {
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<any[]>(spec, 'edges', [])
  const graph = buildGraph(nodes, edges)
  const nodeName = nodeNames(spec)
  const lines = workflowHead(spec)
  const merged = 'Object.assign({}, ...Object.values(inputData ?? {}))'
  const definitions = [hasControlState(nodes) ? ROUTING.replace(merged, `_keepBlocked(Object.values(inputData ?? {}), ${merged})`) : ROUTING]
  const typeOf = (id: string): string => graph.byId.get(id).type

  // a condition's links are its targets; any other edge out of it is taken once it has decided
  const links = new Map<string, Link[]>()
  for (const node of nodes) {
    const targets: string[] = node.type === 'condition'
      ? [...get<any[]>(node, 'branches', []).map((b) => get<string>(b, 'target', '')), get<string>(node, 'default_target', '')]
        .filter((t) => graph.byId.has(t))
      : []
    const out: Link[] = [...new Set(targets)].map((to) => ({ from: node.id, to, via: true }))
    for (const to of graph.fwd.get(node.id) ?? []) if (!targets.includes(to)) out.push({ from: node.id, to })
    links.set(node.id, out)
  }

  const input = nodes.find((n) => n.type === 'input')
  if (!input) {
    lines.push('  // No input node found — chain manually', '  .commit()')
    return ['', lines.join('\n')]
  }

  // a link back to a step still being walked closes a loop
  const forward: Link[] = []
  const back: Link[] = []
  const open = new Set<string>()
  const reached = new Set<string>()
  const search = (id: string): void => {
    reached.add(id)
    open.add(id)
    for (const link of links.get(id) ?? []) {
      if (open.has(link.to)) back.push(link)
      else {
        forward.push(link)
        if (!reached.has(link.to)) search(link.to)
      }
    }
    open.delete(id)
  }
  search(input.id)

  const reaches = (from: string, to: string, passed = new Set<string>()): boolean => {
    if (from === to) return true
    if (passed.has(from)) return false
    passed.add(from)
    return (links.get(from) ?? []).some((l) => reaches(l.to, to, passed))
  }
  // a loop is carried out when a condition in it can leave it
  const loops = back.filter((link) =>
    [...reached].some((id) => typeOf(id) === 'condition' && reaches(id, link.from) && reaches(link.from, id)))
  const endless = back.filter((link) => !loops.includes(link))
  for (const link of endless) {
    warnings.push(endlessLoop(link.from, link.to))
  }

  // dependency order over the links that are left
  const waiting = new Map<string, number>([...reached].map((id) => [id, 0]))
  for (const link of forward) waiting.set(link.to, (waiting.get(link.to) as number) + 1)
  const order: string[] = [input.id]
  for (let i = 0; i < order.length; i++) {
    for (const link of forward) {
      if (link.from !== order[i]) continue
      waiting.set(link.to, (waiting.get(link.to) as number) - 1)
      if (waiting.get(link.to) === 0) order.push(link.to)
    }
  }

  if (loops.length) {
    for (const link of endless) links.set(link.from, (links.get(link.from) as Link[]).filter((l) => l !== link))
    warnUnwiredRoutes(routes, reached, warnings)
    return loopedChain(spec, graph.byId, links, order)
  }

  const parallel = findParallelGroups(nodes, edges)
  const forkToJoin = joinsOfForks(nodes, graph.bwd, parallel)

  // When a node is reached: the tests any one of which is enough, or null for always.
  const tests = new Map<string, string[] | null>([[input.id, null]])
  const testsOf = (id: string): string[] | null => {
    const any = new Set<string>()
    for (const link of forward) {
      if (link.to !== id || dropped.has(link.from)) continue
      const type = typeOf(link.from)
      if (type === 'output') continue
      const own = tests.get(link.from) ?? null
      if (link.via) any.add(`_took(getStepResult, ${dumps(link.from)}, _pick_${nodeName(link.from)}, ${dumps(id)})`)
      else if (['input', 'annotation', 'parallel_fork'].includes(type)) {
        if (!tests.get(link.from)) return null
        for (const test of tests.get(link.from) as string[]) any.add(test)
      } else if (own === null) return null
      else any.add(`_ran(getStepResult, ${dumps(link.from)})`)
    }
    return [...any]
  }

  const used = new Map<string, number>()
  const unique = (name: string) => {
    const n = (used.get(name) ?? 0) + 1
    used.set(name, n)
    return n === 1 ? name : `${name}_${n}`
  }
  const merge = (vid: string) => {
    const id = unique(`_bf_${vid}`)
    definitions.push(`const ${id}Step = _merge(${dumps(id)})\n`)
    lines.push(`  .then(${id}Step)`)
  }
  /** Chains `steps` so they run only where `test` holds (side by side if more than one), and `otherwise` elsewhere. */
  const guarded = (vid: string, test: string[], steps: string[], otherwise: '_passOn' | '_merge') => {
    const runs = unique(`_runs_${vid}`)
    const skip = unique(`_skip_${vid}`)
    definitions.push(`const ${runs} = ({ getStepResult }) => ${test.join(' || ') || 'false'}\nconst ${skip}Step = ${otherwise}(${dumps(skip)})\n`)
    lines.push('  .branch([', ...steps.map((step) => `    [async (ctx) => ${runs}(ctx), ${step}],`),
      `    [async (ctx) => !${runs}(ctx), ${skip}Step],`, '  ])')
  }
  const chain = (vid: string, test: string[] | null) => {
    if (test === null) lines.push(`  .then(${vid}Step)`)
    else {
      guarded(vid, test, [`${vid}Step`], '_passOn')
      merge(vid)
    }
  }

  const done = new Set<string>([input.id])
  const dropped = new Set<string>()
  const visited = new Set<string>([input.id])
  for (const nid of order.slice(1)) {
    visited.add(nid)
    if (done.has(nid)) continue
    const node = graph.byId.get(nid)
    const ntype: string = node.type
    const vid = nodeName(nid)
    const test = testsOf(nid)
    tests.set(nid, test)
    if (dropped.has(nid)) continue
    const sources = forward.filter((l) => l.to === nid)
    if (sources.every((l) => dropped.has(l.from))) {
      dropped.add(nid)
      if (ntype === 'condition' || !NO_STEP.has(ntype)) warnings.push(`step '${nid}' is not wired: it only follows steps that are not`)
      continue
    }

    if (ntype === 'condition') {
      const targets = new Map((links.get(nid) ?? []).filter((l) => l.via).map((l) => [l.to, true]))
      definitions.push(routeStep(node, vid, targets))
      chain(vid, test)
    } else if (ntype === 'parallel_fork') {
      const branches = (parallel.get(nid) ?? []).filter((b) => graph.byId.has(b) && !NO_STEP.has(typeOf(b)))
      if (!branches.length) continue
      const steps = branches.map((b) => `${nodeName(b)}Step`)
      if (test === null) lines.push(`  .parallel([${steps.join(', ')}])`)
      else guarded(vid, test, steps, '_passOn')
      for (const b of branches) {
        done.add(b)
        visited.add(b)
        tests.set(b, test)
      }
      const join = forkToJoin.get(nid)
      if (join === undefined) {
        merge(vid)
        continue
      }
      done.add(join)
      visited.add(join)
      tests.set(join, test)
      if (test === null) lines.push(`  .then(${nodeName(join)}Step)`)
      else {
        guarded(nodeName(join), test, [`${nodeName(join)}Step`], '_merge')
        merge(nodeName(join))
      }
      // only one step between a fork and its join runs
      for (const b of branches) {
        for (const after of graph.fwd.get(b) ?? []) {
          if (after === join || NO_STEP.has(typeOf(after))) continue
          dropped.add(after)
          warnings.push(`step '${after}' is not wired: a branch from '${nid}' is followed for one step only`)
        }
      }
    } else if (!NO_STEP.has(ntype)) chain(vid, test)
  }

  warnUnwiredRoutes(routes, visited, warnings)
  lines.push('  .commit()')
  return [definitions.join('\n'), lines.join('\n')]
}

/** With `codeNodes`, code steps are imported from that module instead of called on the node service. */
export function compileMastra(input: RawSpec, codeNodes?: CodeNodesImport): CompileResult {
  const { result, used } = withCodeNodes(codeNodes, () => compileMastraSpec(input))
  if (!used) return result
  // the import goes with the others, after the header comment
  const at = result.code.indexOf("\nimport { z } from 'zod'\n") + "\nimport { z } from 'zod'\n".length
  const line = codeNodes ? `import * as _codeNodes from ${dumps(codeNodes.module)}\n` : ''
  return { ...result, code: result.code.slice(0, at) + line + result.code.slice(at) }
}

function compileMastraSpec(input: RawSpec): CompileResult {
  checkShape(input)
  const spec = prepareForCodegen(input)
  const warnings: string[] = []
  if (!truthy(get<Node[]>(spec, 'nodes', []))) return { code: '// Empty spec — no nodes to compile.\n', warnings: [] }
  const { nodes, edges, routes } = conditionalEdgesAsNodes(get<Node[]>(spec, 'nodes', []), get<any[]>(spec, 'edges', []), warnings)
  const graphSpec = { ...spec, nodes, edges }

  // target node → the nodes whose output it takes as context
  const contextFrom = new Map<string, string[]>()
  for (const e of edges) {
    const to = edgeTo(e)
    const context = get<string[]>(e, 'context_from', [])
    if (to && truthy(context)) contextFrom.set(to, [...context])
  }

  const steps: string[] = []
  for (const id of topoSort(nodes, edges)) {
    const node = nodes.find((n) => n.id === id)
    if (node && !NO_STEP.has(node.type)) steps.push(stepForNode(node, graphSpec, warnings, contextFrom.get(id)))
  }

  const [routing, chain] = nodes.some((n) => n.type === 'condition')
    ? routedChain(graphSpec, warnings, routes)
    : ['', plainChain(graphSpec, warnings, routes)]
  const memory = nodes.some((n) => isLocalMemory(spec, n)) ? LOCAL_MEMORY : ''
  const gate = hasControlState(nodes) ? ACTION_GATE : ''
  if (gate) warnings.push("control_state: the Mastra export has no harness and resolves no control state; it stops only when the flow's own state holds control_state 'BLOCKED'")
  const code = [header(spec), tools(graphSpec), memory, gate, "// ─── Steps ──────────────────────────────────────────────────────────────────\n", steps.join('\n'), routing, chain].filter(Boolean).join('\n')
  return { code, warnings }
}
