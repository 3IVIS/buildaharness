// registered_node and map_nodes in the exports. A code node's behaviour lives in TypeScript only, so every target calls
// the node service (packages/node-service) with the step's inputs. A model node inside a map is generated as code of its
// own from what it declares (`answer`). Nothing here falls back: an unreachable service, a refusal or a pending approval
// fails the step.
import { SpecError } from './check-shape.js'
import { dumps, repr } from './python.js'

type Json = Record<string, any>

export interface CatalogueNode {
  id: string
  version: number
  kind: string
  approval?: string
  support: Record<string, string>
  prompts?: Record<string, { text: string; slots: string[] }>
  answer?: { system: string; user: string; list: string; output: string; maxTokens: number; temperature?: number }
  input?: Json
  output?: Json
}

/** What the compiler needs of a node manifest (@buildaharness/nodes). */
export interface NodeCatalogue {
  nodes: CatalogueNode[]
}

type Node = Record<string, any>

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const SEGMENTS = String.raw`(\.[\p{L}\p{N}_]+)`
const STATE_PATH = new RegExp(`^\\$\\.state${SEGMENTS}+$`, 'u')
const ITEM_PATH = new RegExp(`^\\$\\.item${SEGMENTS}*$`, 'u')
const STEP_PATH = new RegExp(`^\\$\\.steps\\.([\\p{L}\\p{N}_\\-]+)${SEGMENTS}*$`, 'u')

// The compilers are synchronous and take only a spec; the catalogue that checked it is the one they generate from.
let inUse: NodeCatalogue = { nodes: [] }

export function withCatalogue<T>(catalogue: NodeCatalogue, work: () => T): T {
  const before = inUse
  inUse = catalogue
  try {
    return work()
  } finally {
    inUse = before
  }
}

/**
 * Code nodes imported instead of called over HTTP (Mastra only). `module` is the specifier written into the export's
 * `import`; `exports` maps `<node id>` or `<node id>@<version>` to the name of the function the module exports (default:
 * the node id with every character outside [A-Za-z0-9_$] written as `_`, so `docs.select` is `docs_select`).
 * A step function is `(input, { config, run_id, step, approved? }) => output | Promise<output>`. A step that needs approval is
 * called only after the run was suspended and resumed with `{ approved: true }`; `approved: true` is then in its context.
 */
export interface CodeNodesImport {
  mode: 'import'
  module: string
  exports?: Record<string, string>
}

export function checkCodeNodes(option: unknown): CodeNodesImport | undefined {
  if (option === undefined || option === null) return undefined
  if (!isObject(option) || option['mode'] !== 'import') throw new SpecError("code_nodes must be an object {mode: 'import', module, exports?}")
  const { module, exports = {} } = option as { module?: unknown; exports?: unknown }
  if (typeof module !== 'string' || !module || module.length > 512 || /[\u0000-\u001f\u007f]/.test(module)) {
    throw new SpecError('code_nodes.module must be a module specifier of at most 512 characters, without control characters')
  }
  if (!isObject(exports)) throw new SpecError('code_nodes.exports must map node ids to export names')
  for (const [key, name] of Object.entries(exports)) {
    if (typeof name !== 'string' || !/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(name)) throw new SpecError(`code_nodes.exports '${key}' must be an identifier`)
  }
  return { mode: 'import', module, exports: exports as Record<string, string> }
}

let codeImport: (CodeNodesImport & { used: boolean }) | undefined

/** Runs `work` with code nodes imported; `used` says whether the generated code needs the import. */
export function withCodeNodes<T>(option: CodeNodesImport | undefined, work: () => T): { result: T; used: boolean } {
  const before = codeImport
  const mine = option ? { ...option, used: false } : undefined
  codeImport = mine
  try {
    const result = work()
    return { result, used: mine?.used ?? false }
  } finally {
    codeImport = before
  }
}

const exportName = (id: string, version: unknown, exports: Record<string, string> | undefined) =>
  exports?.[`${id}@${version}`] ?? exports?.[id] ?? id.replace(/[^A-Za-z0-9_$]/g, '_')

/** `call(node, version, input, config, step)` that runs the imported function of the node, for the nodes named. */
function importedCall(uses: Node[]): string {
  const option = codeImport!
  option.used = true
  const names = Object.fromEntries(uses.map((use) => [`${use['node_id']}@${use['node_version']}`, exportName(String(use['node_id']), use['node_version'], option.exports)]))
  return `    const names = ${dumps(names)}
    const runId = process.env.BUILDAHARNESS_RUN_ID || (globalThis.__bahRunId ??= String(Date.now()) + '-' + String(Math.random()).slice(2))
    const call = async (node, version, input, config, step, approved) => {
      // fatal: a step that is not exported fails the flow, also inside a map
      const fn = _codeNodes[names[node + '@' + version]]
      if (typeof fn !== 'function') throw Object.assign(new Error('the module has no step function ' + names[node + '@' + version] + ' for ' + node + '@' + version), { fatal: true })
      const output = await fn(structuredClone(input), { config, run_id: runId, step, ...(approved ? { approved: true } : {}) })
      if (output === null || typeof output !== 'object' || Array.isArray(output)) throw new Error(node + ' did not answer with an object')
      return output
    }`
}

const find = (catalogue: NodeCatalogue, use: Node) => catalogue.nodes.find((n) => n.id === use['node_id'] && n.version === use['node_version'])

/** Only what the generated validator reads; anything else in a schema would be a check the export silently left out. */
const SCHEMA_KEYS: Record<string, string[]> = {
  object: ['type', 'properties', 'required', 'additionalProperties', 'description'],
  array: ['type', 'items', 'maxItems', 'description'],
  string: ['type', 'enum', 'minLength', 'maxLength', 'description'],
  number: ['type', 'description'],
  integer: ['type', 'description'],
  boolean: ['type', 'description'],
}

function checkSchema(schema: unknown, where: string, fail: (detail: string) => never): void {
  if (!isObject(schema)) fail(`${where} has no schema the export can check`)
  const type = schema['type']
  const allowed = typeof type === 'string' && Object.prototype.hasOwnProperty.call(SCHEMA_KEYS, type) ? SCHEMA_KEYS[type]! : fail(`${where} has no schema the export can check`)
  const other = Object.keys(schema).filter((key) => !allowed.includes(key))
  if (other.length) fail(`${where} uses ${other.join(', ')}, which the export cannot check`)
  // unknown keys are dropped, as zod does; a schema that keeps them would read differently
  if (type === 'object' && schema['additionalProperties'] !== undefined && schema['additionalProperties'] !== false) fail(`${where} keeps unknown fields, which the export cannot do`)
  if (type === 'object') for (const [key, value] of Object.entries((schema['properties'] ?? {}) as Json)) checkSchema(value, `${where}.${key}`, fail)
  if (type === 'array') checkSchema(schema['items'], `${where}[]`, fail)
}

/** Throws unless every registered_node and map_nodes of the spec can be exported to `runtime`. */
export function checkRegisteredNodes(spec: Record<string, any>, runtime: string, catalogue: NodeCatalogue, importing = false): void {
  const nodes: Node[] = Array.isArray(spec?.['nodes']) ? spec['nodes'] : []
  const stateKeys = new Set(Object.keys(isObject(spec?.['state_schema']?.properties) ? spec['state_schema'].properties : {}))
  for (const node of nodes) {
    if (!isObject(node) || (node['type'] !== 'registered_node' && node['type'] !== 'map_nodes')) continue
    const fail = (detail: string): never => {
      throw new SpecError(`node '${node['id']}': ${detail}`)
    }
    // an imported code step that needs approval suspends the run for the host to decide (a registered_node on its own); inside a map it cannot
    const known = (use: Node, inMap = false): CatalogueNode => {
      const found = find(catalogue, use)
      const ref = `${use['node_id']}@${use['node_version']}`
      if (!found) return fail(`there is no registered node ${ref}`)
      if ((found.support[runtime] ?? 'missing') === 'missing') fail(`${ref} does not support ${runtime}`)
      if (use['config'] !== undefined && !isObject(use['config'])) fail('config must be an object')
      if (importing && inMap && found.kind === 'code' && found.approval && found.approval !== 'none') fail(`${ref} needs approval, which a step imported into a map cannot ask for`)
      return found
    }

    if (node['type'] === 'registered_node') {
      const found = find(catalogue, node)
      if (found && found.kind !== 'code') fail(`${found.id}@${found.version} is a ${found.kind} node; on its own only code nodes can be exported yet`)
      known(node)
      for (const [field, from] of Object.entries(isObject(node['input_map']) ? node['input_map'] : {})) {
        if (typeof from !== 'string' || !STATE_PATH.test(from)) fail(`input_map '${field}' must be a $.state path`)
      }
      // the exports keep state in declared keys, so what a node returns has to be given a place
      const outputs = Object.entries(isObject(node['output_map']) ? node['output_map'] : {})
      if (!outputs.length) fail('an exported registered_node needs an output_map')
      for (const [field, to] of outputs) {
        if (typeof to !== 'string' || !stateKeys.has(to)) fail(`output_map '${field}' must name a key of state_schema.properties`)
      }
      continue
    }

    if (typeof node['over'] !== 'string' || !STATE_PATH.test(node['over'])) fail('over must be a $.state path')
    if (typeof node['output_key'] !== 'string' || !stateKeys.has(node['output_key'])) fail('output_key must name a key of state_schema.properties')
    const steps: unknown = node['steps']
    if (!Array.isArray(steps) || !steps.length || !steps.every(isObject)) fail('steps must be a list of at least one step')
    const earlier = new Set<string>()
    for (const step of steps as Node[]) {
      if (typeof step['id'] !== 'string' || !step['id'] || earlier.has(step['id'])) fail('every step needs an id of its own')
      const found = known(step, true)
      for (const [field, from] of Object.entries(isObject(step['input_map']) ? step['input_map'] : {})) {
        const named = typeof from === 'string' ? STEP_PATH.exec(from) : null
        if (typeof from !== 'string' || !(STATE_PATH.test(from) || ITEM_PATH.test(from) || (named && earlier.has(named[1]!)))) {
          fail(`step '${step['id']}': input_map '${field}' must be a $.item, $.state or earlier $.steps path`)
        }
      }
      if (found.kind === 'model') {
        const ref = `${found.id}@${found.version}`
        const answer = found.answer ?? fail(`${ref} does not say how its answer is read, so it cannot be exported`)
        if (isObject(step['config']) && Object.keys(step['config']).length) fail(`step '${step['id']}': a model node's config is not exported`)
        if (typeof found.prompts?.[answer.system]?.text !== 'string') fail(`${ref} has no prompt "${answer.system}"`)
        checkSchema(found.input, `${ref} input`, fail)
        checkSchema(found.output?.['properties']?.[answer.output]?.items, `${ref} ${answer.output}[]`, fail)
      }
      earlier.add(step['id'])
    }
  }
}

const inputs = (node: Node) => Object.entries((node['input_map'] ?? {}) as Record<string, string>)
const outputs = (node: Node) => Object.entries((node['output_map'] ?? {}) as Record<string, string>)

/**
 * The Python lines of a step. `resolve` reads a state path, `result` wraps the dict of updates in what the step
 * returns, and `call` is how call_node is invoked with its arguments.
 */
export function pythonNodeStep(
  node: Node,
  resolve: (path: string) => string,
  result: (updates: string) => string = (updates) => updates,
  call: (args: string) => string = (args) => `call_node(${args})`,
): string[] {
  const given = inputs(node).map(([field, from]) => `${repr(field)}: ${resolve(from)}`)
  const taken = outputs(node).map(([field, key]) => `(${repr(field)}, ${repr(key)})`)
  return [
    `# registered node ${repr(`${node['node_id']}@${node['node_version']}`)}, run by the node service`,
    'from buildaharness_nodes import call_node',
    `_in = {k: v for k, v in {${given.join(', ')}}.items() if v is not None}`,
    `_out = ${call(`${repr(node['node_id'])}, ${repr(node['node_version'])}, _in, ${repr(node['config'] ?? {})}, ${repr(node['id'])}`)}`,
    result(`{key: _out[field] for field, key in [${taken.join(', ')}] if field in _out}`),
  ]
}

interface ResolvedStep {
  use: Node
  /** Set for a model step: what to generate it from. */
  model?: { ref: string; system: string; user: string; list: string; output: string; maxTokens: number; temperature?: number; input: Json; item: Json }
}

function resolveSteps(node: Node): ResolvedStep[] {
  return (node['steps'] as Node[]).map((use) => {
    const found = find(inUse, use)
    if (!found) throw new SpecError(`node '${node['id']}': there is no registered node ${use['node_id']}@${use['node_version']}`)
    if (found.kind !== 'model') return { use }
    const answer = found.answer!
    const prompt = found.prompts![answer.system]!
    // no fragments in an export, so slot markers leave nothing
    const system = prompt.slots.reduce((text, slot) => text.split(`{{${slot}}}`).join(''), prompt.text)
    const { input, output } = found as { input: Json; output: Json }
    return { use, model: { ...answer, ref: `${found.id}@${found.version}`, system, input, item: output['properties'][answer.output].items } }
  })
}

// Read the way the TypeScript node reads (aielia model-json.ts and zod): recover the JSON, drop unknown fields.
const PYTHON_READERS = `def _bah_at(value, path):
    for key in path:
        if isinstance(value, dict):
            value = value.get(key)
        elif isinstance(value, list) and key.isdigit() and int(key) < len(value):
            value = value[int(key)]
        else:
            return None
    return value

def _bah_read(value, schema, where):
    kind = schema['type']
    types = {'object': dict, 'array': list, 'string': str, 'boolean': bool, 'integer': int, 'number': (int, float)}
    if not isinstance(value, types[kind]) or (kind in ('integer', 'number') and isinstance(value, bool)):
        raise ValueError(where + ' is not of type ' + kind)
    if 'enum' in schema and value not in schema['enum']:
        raise ValueError(where + ' is not one of the allowed values')
    if kind == 'string' and len(value) < schema.get('minLength', 0):
        raise ValueError(where + ' is too short')
    # zod counts UTF-16 code units, so an emoji counts two
    if kind == 'string' and 'maxLength' in schema and len(value.encode('utf-16-le', 'surrogatepass')) // 2 > schema['maxLength']:
        raise ValueError(where + ' is too long')
    if kind == 'array' and len(value) > schema.get('maxItems', len(value)):
        raise ValueError(where + ' has too many elements')
    if kind == 'array':
        return [_bah_read(item, schema['items'], where) for item in value]
    if kind != 'object':
        return value
    missing = [key for key in schema.get('required', []) if key not in value]
    if missing:
        raise ValueError(where + ' lacks ' + ', '.join(missing))
    return {key: _bah_read(value[key], sub, where + '.' + key) for key, sub in schema.get('properties', {}).items() if key in value}

def _bah_json(text):
    import json, re
    try:
        return json.loads(text)
    except ValueError:
        pass
    fenced = re.match(r'^\\s*\\x60\\x60\\x60(?:json)?\\s*([\\s\\S]*?)\\s*\\x60\\x60\\x60\\s*$', text, re.IGNORECASE)
    if fenced:
        try:
            return json.loads(fenced[1])
        except ValueError:
            pass
    closers = {'{': '}', '[': ']'}
    for start in [i for i, c in enumerate(text) if c in closers][:64]:
        end = text.rfind(closers[text[start]])
        if end <= start:
            continue
        try:
            return json.loads(text[start:end + 1])
        except ValueError:
            pass
    raise ValueError('the answer is not JSON')
`

export interface PythonModelCall {
  system: string
  /** A Python expression for the user message. */
  user: string
  maxTokens: number
  /** What the node asks at; 0 when it says nothing. */
  temperature: number
}

export interface PythonTarget {
  /** Reads a state path. */
  resolve: (path: string) => string
  result: (updates: string) => string
  call?: (args: string) => string
  /** Lines that ask the model and leave the answer's text in `_text`. */
  ask: (request: PythonModelCall) => string[]
}

const pythonPath = (path: string) => `[${path.split('.').slice(2).map(repr).join(', ')}]`

/** The Python lines of a map_nodes step: each item in turn, an item's failure kept as its result, as the runtime does. */
export function pythonMapStep(node: Node, { resolve, result, call = (args) => `call_node(${args})`, ask }: PythonTarget): string[] {
  const read = (from: string) => {
    if (from.startsWith('$.item')) return `_bah_at(_item, ${pythonPath(from)})`
    if (from.startsWith('$.steps.')) return `_bah_at(_steps, ${pythonPath(from)})`
    return resolve(from)
  }
  const steps = resolveSteps(node).flatMap(({ use, model }) => {
    const given = inputs(use).map(([field, from]) => `${repr(field)}: ${read(from)}`)
    const lines = [`# step ${repr(use['id'])}: ${repr(`${use['node_id']}@${use['node_version']}`)}`, `_in = {k: v for k, v in {${given.join(', ')}}.items() if v is not None}`]
    const at = `_steps[${repr(use['id'])}]`
    if (!model) {
      const args = `${repr(use['node_id'])}, ${repr(use['node_version'])}, _in, ${repr(use['config'] ?? {})}, ${repr(`${node['id']}/${use['id']}/`)} + str(_index)`
      return [...lines, `${at} = ${call(args)}`]
    }
    return [
      ...lines,
      `_in = _bah_read(_in, ${repr(model.input)}, 'input')`,
      ...ask({ system: model.system, user: `_in[${repr(model.user)}]`, maxTokens: model.maxTokens, temperature: model.temperature ?? 0 }),
      '_answer = _bah_json(_text)',
      `_listed = _answer.get(${repr(model.list)}) if isinstance(_answer, dict) else None`,
      '_kept = []',
      'for _entry in _listed if isinstance(_listed, list) else []:',
      '    try:',
      `        _kept.append(_bah_read(_entry, ${repr(model.item)}, 'entry'))`,
      '    except ValueError:',
      '        pass',
      'if not _kept:',
      `    raise ValueError(${repr(`${model.ref}: the answer held no usable entry`)})`,
      `${at} = {${repr(model.output)}: _kept}`,
    ]
  })
  return [
    `# map_nodes: the same steps for each item of ${repr(node['over'])}, one item at a time`,
    'from buildaharness_nodes import NodeFailed, NodeServiceError, call_node',
    ...PYTHON_READERS.split('\n'),
    `_items = ${resolve(node['over'])}`,
    'if not isinstance(_items, list):',
    `    raise RuntimeError(${repr(`node '${node['id']}': ${node['over']} is not a list`)})`,
    '_results = []',
    'for _index, _item in enumerate(_items):',
    '    _steps = {}',
    '    try:',
    ...steps.map((line) => `        ${line}`),
    '    except Exception as _error:',
    '        # a node that failed fails its item; no service, no answer from it or a wanted approval fails the flow',
    '        if isinstance(_error, NodeServiceError) and not isinstance(_error, NodeFailed):',
    '            raise',
    "        _results.append({'status': 'error', 'error': str(_error)})",
    '    else:',
    "        _results.append({'status': 'ok', 'outputs': _steps})",
    result(`{${repr(node['output_key'])}: _results}`),
  ]
}

/** `call(node, version, input, config, step)` against the node service. */
const MASTRA_CALL = `    const url = process.env.NODE_SERVICE_URL ?? ''
    const secret = process.env.NODE_SERVICE_SECRET ?? ''
    if (!/^https?:/.test(url) || !secret) throw new Error('NODE_SERVICE_URL and NODE_SERVICE_SECRET are not set: the node service is needed')
    const runId = process.env.BUILDAHARNESS_RUN_ID || (globalThis.__bahRunId ??= String(Date.now()) + '-' + String(Math.random()).slice(2))
    const call = async (node, version, input, config, step) => {
      // fatal: no service, no answer from it or a wanted approval fails the flow, also inside a map
      const fatal = (message) => Object.assign(new Error(message), { fatal: true })
      const response = await fetch(url.replace(/\\/$/, '') + '/v1/run', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
        body: JSON.stringify({ protocol: 1, node, version, input, config, run_id: runId, step }),
      }).catch((error) => {
        throw fatal('the node service cannot be reached: ' + error.message)
      })
      const answer = await response.json().catch(() => null)
      if (!response.ok) {
        const failed = ['input', 'config', 'output', 'timeout', 'budget', 'failed', 'approval'].includes(answer?.code)
        const refused = 'the node service refused (' + response.status + ') ' + (answer?.message ?? '')
        throw failed ? new Error(refused) : fatal(refused)
      }
      if (answer?.status === 'approval_required') {
        throw fatal('this step needs approval: buildaharness-node-service approve ' + answer.approval_id + ', then run again with BUILDAHARNESS_RUN_ID=' + runId)
      }
      if (answer?.status !== 'ok' || !answer.output) throw fatal('the node service gave an answer that cannot be read')
      return answer.output
    }`

const given = (node: Node, value: (path: string) => string) => inputs(node).map(([field, from]) => `[${dumps(field)}, ${value(from)}]`)
const present = (entries: string[]) => `Object.fromEntries([${entries.join(', ')}].filter(([, v]) => v !== null && v !== undefined))`

/** The lines of an imported step that needs approval, after `input` is read: suspend, then run only once approved. */
const APPROVAL_GATE = (node: Node): string => `    // needs approval: suspend with what is to be approved; the host resumes with { approved: true | false }, nothing else lets it run
    if (resumeData === undefined || resumeData === null) {
      await suspend({ approval: { node: ${dumps(`${node['node_id']}@${node['node_version']}`)}, step: ${dumps(node['id'])}, input } })
      return state
    }
    if (resumeData.approved !== true) throw Object.assign(new Error(${dumps(`${node['node_id']}@${node['node_version']}`)} + ' was not approved'), { fatal: true })
`

/** The body of a Mastra step. `value` reads a state path from the step's `state`. */
export function mastraNodeStep(node: Node, value: (path: string) => string): string {
  const taken = outputs(node).map(([field, key]) => `[${dumps(field)}, ${dumps(key)}]`)
  const found = find(inUse, node)
  // Approval is the host's: the run suspends with what is to be approved, and goes on only when it is resumed with { approved: true }.
  const approval = codeImport && found?.kind === 'code' && found.approval === 'required' ? APPROVAL_GATE(node) : ''
  return `    // registered node, ${codeImport ? 'imported from the host module' : 'run by the node service'}
    const state = inputData ?? {}
${codeImport ? importedCall([node]) : MASTRA_CALL}
    const input = ${present(given(node, value))}
${approval}    const output = await call(${dumps(node['node_id'])}, ${dumps(node['node_version'])}, input, ${dumps(node['config'] ?? {})}, ${dumps(node['id'])}${approval ? ', true' : ''})
    const updates = Object.fromEntries([${taken.join(', ')}].filter(([f]) => f in output).map(([f, k]) => [k, output[f]]))
    return { ...state, ...updates }`
}

const MASTRA_READERS = `    const at = (value, path) => path.reduce((v, key) => (v !== null && typeof v === 'object' ? v[key] : undefined), value)
    const read = (value, schema, where) => {
      const kind = schema.type
      const fits = kind === 'array' ? Array.isArray(value) : kind === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
        : kind === 'integer' ? Number.isInteger(value) : typeof value === kind
      if (!fits) throw new Error(where + ' is not of type ' + kind)
      if (schema.enum && !schema.enum.includes(value)) throw new Error(where + ' is not one of the allowed values')
      if (kind === 'string' && value.length < (schema.minLength ?? 0)) throw new Error(where + ' is too short')
      if (kind === 'string' && value.length > (schema.maxLength ?? value.length)) throw new Error(where + ' is too long')
      if (kind === 'array' && value.length > (schema.maxItems ?? value.length)) throw new Error(where + ' has too many elements')
      if (kind === 'array') return value.map((item) => read(item, schema.items, where))
      if (kind !== 'object') return value
      const missing = (schema.required ?? []).filter((key) => !(key in value))
      if (missing.length) throw new Error(where + ' lacks ' + missing.join(', '))
      return Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([key]) => key in value).map(([key, sub]) => [key, read(value[key], sub, where + '.' + key)]))
    }
    const parse = (text) => {
      const tryParse = (part) => { try { return { value: JSON.parse(part) } } catch { return undefined } }
      const whole = tryParse(text)
      if (whole) return whole.value
      const fenced = /^\\s*\\x60\\x60\\x60(?:json)?\\s*([\\s\\S]*?)\\s*\\x60\\x60\\x60\\s*$/i.exec(text)
      const inside = fenced && tryParse(fenced[1])
      if (inside) return inside.value
      const closers = { '{': '}', '[': ']' }
      const starts = [...text.matchAll(/[{[]/g)].map((m) => m.index).slice(0, 64)
      for (const start of starts) {
        const end = text.lastIndexOf(closers[text[start]])
        const found = end > start && tryParse(text.slice(start, end + 1))
        if (found) return found.value
      }
      throw new Error('the answer is not JSON')
    }`

/** The body of a Mastra map_nodes step. `ask` is the lines that leave the model's answer in `text`. */
export function mastraMapStep(node: Node, value: (path: string) => string, ask: (request: { system: string; user: string; maxTokens: number; temperature: number }) => string[]): string {
  const path = (from: string) => dumps(from.split('.').slice(2))
  const expression = (from: string) => {
    if (from.startsWith('$.item')) return `at(item, ${path(from)})`
    if (from.startsWith('$.steps.')) return `at(steps, ${path(from)})`
    return value(from)
  }
  const steps = resolveSteps(node).flatMap(({ use, model }) => {
    const at = `steps[${dumps(use['id'])}]`
    const input = present(given(use, expression))
    if (!model) {
      return [`{`, `  const input = ${input}`, `  ${at} = await call(${dumps(use['node_id'])}, ${dumps(use['node_version'])}, input, ${dumps(use['config'] ?? {})}, ${dumps(`${node['id']}/${use['id']}/`)} + index)`, `}`]
    }
    return [
      `{`,
      `  const input = read(${input}, ${dumps(model.input)}, 'input')`,
      ...ask({ system: model.system, user: `input[${dumps(model.user)}]`, maxTokens: model.maxTokens, temperature: model.temperature ?? 0 }).map((line) => `  ${line}`),
      `  const listed = parse(text)?.[${dumps(model.list)}]`,
      `  const kept = (Array.isArray(listed) ? listed : []).flatMap((entry) => { try { return [read(entry, ${dumps(model.item)}, 'entry')] } catch { return [] } })`,
      `  if (!kept.length) throw new Error(${dumps(`${model.ref}: the answer held no usable entry`)})`,
      `  ${at} = { ${dumps(model.output)}: kept }`,
      `}`,
    ]
  })
  const codeUses = resolveSteps(node).filter(({ model }) => !model).map(({ use }) => use)
  return `    // map_nodes: the same steps for each item, one item at a time
    const state = inputData ?? {}
${codeImport ? (codeUses.length ? importedCall(codeUses) : '') : MASTRA_CALL}
${MASTRA_READERS}
    const items = ${value(node['over'])}
    if (!Array.isArray(items)) throw new Error(${dumps(`node '${node['id']}': ${node['over']} is not a list`)})
    const results = []
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      const steps = {}
      try {
${steps.map((line) => `        ${line}`).join('\n')}
        results.push({ status: 'ok', outputs: steps })
      } catch (error) {
        if (error?.fatal) throw error
        results.push({ status: 'error', error: String(error?.message ?? error) })
      }
    }
    return { ...state, ${dumps(node['output_key'])}: results }`
}
