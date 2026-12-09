// Compiler mode `harnessNodes: 'service'` for the Python targets (LangGraph, CrewAI, Microsoft Agent Framework): a harness
// canvas node is not compiled to in-process Python harness code but to a call to the node service
// (POST /v1/harness/node, docs/node-service-harness-api.md), and the action gate to POST /v1/harness/action-gate. The
// Python side is `buildaharness_harness_client.py` (packages/compiler/python), standard library only.
//
// 'local' (the default) writes what the compilers always wrote; nothing here is reached in that mode.
import { SpecError } from './check-shape.js'
import { get, repr, truthy } from './python.js'

type Node = Record<string, any>

export type HarnessNodes = 'local' | 'service'
export interface HarnessOptions {
  /** Where the harness canvas nodes run: in this process's Python harness package ('local', default) or in the node service. */
  harnessNodes?: HarnessNodes
}

/** The mode of the compile in progress. A compile is synchronous, so a module-level setting restored in `finally` is safe. */
let mode: HarnessNodes = 'local'
export const serviceMode = (): boolean => mode === 'service'

/** Checks the option's value: anything but the two names is refused, not silently read as 'local'. */
export function checkHarnessNodes(value: unknown): HarnessNodes | undefined {
  if (value === undefined || value === null) return undefined
  if (value === 'local' || value === 'service') return value
  throw new SpecError(`harnessNodes must be 'local' or 'service', not ${repr(value)}`)
}

/** Runs `fn` in the given mode (the current one when `requested` is undefined, so a nested compile inherits it). */
export function withHarnessMode<T>(requested: unknown, fn: () => T): T {
  const next = checkHarnessNodes(requested)
  const before = mode
  if (next !== undefined) mode = next
  try {
    return fn()
  } finally {
    mode = before
  }
}

// ─── What the service does not serve ─────────────────────────────────────────

/** The process helpers of the Python harness (`harness.process_tools`), which the node service does not serve. */
const UNSERVED = ['list_processes', 'load_process', 'get_current_step', 'complete_step']
const UNSERVED_REF = new RegExp(`(^|[.:/])(${UNSERVED.join('|')})$|(^|[./@])process_tools([.:/]|$)|(^|[:/.])harness_state$`)

/** Every fn_ref-like string of a spec: a transform's, a join's, a branch condition's, a tool's, a speaker selection's. */
function* refsOf(spec: Node): Generator<[where: string, ref: string]> {
  const tools = get<Node>(spec, 'tools', {})
  if (tools && typeof tools === 'object') {
    for (const [id, tool] of Object.entries(tools)) if (tool && typeof tool === 'object' && typeof (tool as Node)['tool_ref'] === 'string') yield [`tool '${id}' tool_ref`, (tool as Node)['tool_ref']]
  }
  for (const node of get<Node[]>(spec, 'nodes', [])) {
    if (!node || typeof node !== 'object') continue
    const at = `node '${String(node['id'])}'`
    if (typeof node['fn_ref'] === 'string') yield [`${at} fn_ref`, node['fn_ref']]
    if (typeof node['join_fn_ref'] === 'string') yield [`${at} join_fn_ref`, node['join_fn_ref']]
    const cfg = node['config']
    if (cfg && typeof cfg === 'object' && typeof cfg['speaker_selection_fn_ref'] === 'string') yield [`${at} speaker_selection_fn_ref`, cfg['speaker_selection_fn_ref']]
    for (const branch of Array.isArray(node['branches']) ? node['branches'] : []) {
      const condition = branch && typeof branch === 'object' ? branch['condition'] : null
      if (condition && typeof condition === 'object' && typeof condition['fn_ref'] === 'string') yield [`${at} branch condition fn_ref`, condition['fn_ref']]
    }
  }
}

/**
 * Compile-time refusal of what the node service cannot do, so that a flow never fails on it half way through a run:
 *  - a fn_ref naming `list_processes`, `load_process`, `get_current_step` or `complete_step` (or `harness.process_tools`, or
 *    `harness_state`): those run on the Python harness state, which does not exist in this mode.
 *  - a harness node that reads its input from a key that is not a string.
 */
export function checkServiceSupported(spec: Node): void {
  const [first] = unservedFeatures(spec)
  if (first) throw new SpecError(first.message)
}

export interface UnservedFeature {
  /** What the flow uses, e.g. `node 'a' fn_ref` + the reference. */
  feature: string
  /** The refusal text `checkServiceSupported` throws. */
  message: string
}

/**
 * What a flow uses that service mode refuses (the reasons `checkServiceSupported` refuses on), in flow order; empty when
 * the flow compiles in service mode. Pure: a host can ask before it chooses the mode (the web adapter's `auto`).
 */
export function unservedFeatures(spec: Node): UnservedFeature[] {
  const found: UnservedFeature[] = []
  for (const [where, ref] of refsOf(spec)) {
    if (UNSERVED_REF.test(ref)) {
      found.push({
        feature: `${where} ${repr(ref)}`,
        message:
          `harnessNodes 'service' cannot compile ${where} ${repr(ref)}: the node service does not serve ${UNSERVED.join(', ')} or the Python harness state (harness_state); ` +
          "use a process_concept node, or compile with harnessNodes 'local'",
      })
    }
  }
  const meta = get<Node>(spec, 'harness_meta', {})
  if (meta && typeof meta === 'object' && 'input_key' in meta && typeof meta['input_key'] !== 'string') {
    found.push({ feature: 'harness_meta.input_key that is not a string', message: `harnessNodes 'service': harness_meta.input_key must be a string, not ${repr(meta['input_key'])}` })
  }
  return found
}

// ─── The code of a node ──────────────────────────────────────────────────────

const configOf = (node: Node): Node => (truthy(node['harness_config']) ? node['harness_config'] : {})

/** The flow-state keys a node's code reads. world_model_state is read by every node (it seeds an empty run on turn 2+). */
function flowKeys(node: Node, inputKey: string): string[] {
  const keys: string[] = ['world_model_state']
  const config = configOf(node)
  switch (node['type']) {
    case 'gather_evidence':
      keys.push('tool_output', inputKey)
      break
    case 'update_world_model':
      keys.push('observations')
      break
    case 'verification_gate':
      keys.push('result')
      if (get<unknown>(config, 'result_key', 'result') !== 'result') keys.push(String(get(config, 'result_key', 'result')))
      break
    case 'recovery_node':
      keys.push('verification_result')
      break
    default:
      break
  }
  return [...new Set(keys)]
}

/** The names a node's code leaves in its Python scope, which the client keeps as the (JSON-shaped) values the service gives. */
const LOCALS: Record<string, string[]> = {
  world_model: ['wm_snapshot'],
  hypothesis_set: ['hypothesis_result'],
  control_state: ['control_state'],
  task_graph_node: ['task_graph_result'],
  verification_gate: ['verify_result'],
  experience_store_node: ['warm_start_result'],
  reviewer_pass: ['reviewer_result'],
}

export interface ServiceBody {
  /** The Python expression for the run's id: `state.get('_harness_run', '')`, or `None` where the client keeps it. */
  run: string
  inputKey: unknown
  /** Whether the flow state itself appends to `observations` (LangGraph's reducer): LangGraph true, CrewAI and MAF false. */
  appends: boolean
  model: unknown
  /** A flow that can be resumed: the service never drops its run to make room. */
  checkpointed: boolean
}

/** The body of a harness node's function, without indentation: one call to the service, and the flow-state update it gives. */
export function serviceBody(node: Node, o: ServiceBody): string {
  const inputKey = typeof o.inputKey === 'string' ? o.inputKey : 'input'
  let config = configOf(node)
  // as the local verification gate reads it: a list of layer names
  if (node['type'] === 'verification_gate' && truthy(config['enabled_layers'])) config = { ...config, enabled_layers: [...(config['enabled_layers'] as unknown[])] }
  const keys = flowKeys(node, inputKey)
  const args = [
    o.run,
    repr(node['type']),
    repr(config),
    `{k: state[k] for k in ${repr(keys)} if k in state}`,
  ]
  const kw = [`input_key=${repr(inputKey)}`, `appends_observations=${repr(o.appends)}`]
  if (typeof o.model === 'string') kw.push(`model=${repr(o.model)}`)
  if (o.checkpointed) kw.push('checkpointed=True')
  const assigned = (LOCALS[node['type']] ?? []).map((name) => `${name} = _hn['locals'].get(${repr(name)})  # JSON-shaped, as the service gives it\n`).join('')
  return `# Harness node, run by the node service (NODE_SERVICE_URL), not in this process
_hn = _harness_node(
    ${args.join(',\n    ')},
    ${kw.join(', ')},
)
${assigned}return _hn['flow_state_update']
`
}

/** The action gate: the same function name and parameters as the local one, asking the service. */
export const serviceActionGate = (parameters: string, run: string): string => `# ─── Action gate ─────────────────────────────────────────────────────────────
def _check_action(${parameters}) -> None:
    """The harness's action gate, asked of the node service: while the control state is BLOCKED nothing is done, and the
    run halts (EscalationHalt, as the in-process gate raises it)."""
    _harness_gate(${run}, node_id)

`

/** The import every service-mode preamble starts with. The client is `buildaharness_harness_client.py`. */
export const SERVICE_IMPORT = `from buildaharness_harness_client import (
    harness_gate as _harness_gate,
    harness_node as _harness_node,
    harness_run_id as _harness_run_id,
    harness_state,
    list_processes,
    load_process,
    get_current_step,
    complete_step,
    new_run as _harness_new_run,
)
`
