// registered_node in the exports. A code node's behaviour lives in TypeScript only, so every target calls the node
// service (packages/node-service) with the step's inputs and writes what comes back into the state. Nothing here falls
// back: an unreachable service, a refusal or a pending approval fails the step.
import { SpecError } from './check-shape.js'
import { dumps, repr } from './python.js'

/** What the compiler needs of a node manifest (@buildaharness/nodes). */
export interface NodeCatalogue {
  nodes: { id: string; version: number; kind: string; support: Record<string, string> }[]
}

type Node = Record<string, any>

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const STATE_PATH = /^\$\.state\.[\p{L}\p{N}_]+(\.[\p{L}\p{N}_]+)*$/u

/** Throws unless every registered_node of the spec can be exported to `runtime`. */
export function checkRegisteredNodes(spec: Record<string, any>, runtime: string, catalogue: NodeCatalogue): void {
  const nodes: Node[] = Array.isArray(spec?.['nodes']) ? spec['nodes'] : []
  const stateKeys = new Set(Object.keys(isObject(spec?.['state_schema']?.properties) ? spec['state_schema'].properties : {}))
  for (const node of nodes) {
    if (!isObject(node) || node['type'] !== 'registered_node') continue
    const fail = (detail: string) => {
      throw new SpecError(`node '${node['id']}': ${detail}`)
    }
    const known = catalogue.nodes.find((n) => n.id === node['node_id'] && n.version === node['node_version'])
    const ref = `${node['node_id']}@${node['node_version']}`
    if (!known) fail(`there is no registered node ${ref}`)
    if (known!.kind !== 'code') fail(`${ref} is a ${known!.kind} node; only code nodes can be exported yet`)
    if ((known!.support[runtime] ?? 'missing') === 'missing') fail(`${ref} does not support ${runtime}`)
    if (node['config'] !== undefined && !isObject(node['config'])) fail('config must be an object')
    for (const [field, from] of Object.entries(isObject(node['input_map']) ? node['input_map'] : {})) {
      if (typeof from !== 'string' || !STATE_PATH.test(from)) fail(`input_map '${field}' must be a $.state path`)
    }
    // the exports keep state in declared keys, so what a node returns has to be given a place
    const outputs = Object.entries(isObject(node['output_map']) ? node['output_map'] : {})
    if (!outputs.length) fail('an exported registered_node needs an output_map')
    for (const [field, to] of outputs) {
      if (typeof to !== 'string' || !stateKeys.has(to)) fail(`output_map '${field}' must name a key of state_schema.properties`)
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

/** The body of a Mastra step. `value` reads a state path from the step's `state`. */
export function mastraNodeStep(node: Node, value: (path: string) => string): string {
  const given = inputs(node).map(([field, from]) => `[${dumps(field)}, ${value(from)}]`)
  const request = `{ protocol: 1, node: ${dumps(node['node_id'])}, version: ${dumps(node['node_version'])}, input, config: ${dumps(node['config'] ?? {})}, run_id: runId, step: ${dumps(node['id'])} }`
  const taken = outputs(node).map(([field, key]) => `[${dumps(field)}, ${dumps(key)}]`)
  return `    // registered node, run by the node service
    const state = inputData ?? {}
    const url = process.env.NODE_SERVICE_URL ?? ''
    const secret = process.env.NODE_SERVICE_SECRET ?? ''
    if (!/^https?:/.test(url) || !secret) throw new Error('NODE_SERVICE_URL and NODE_SERVICE_SECRET are not set: the node service is needed')
    const runId = process.env.BUILDAHARNESS_RUN_ID || (globalThis.__bahRunId ??= String(Date.now()) + '-' + String(Math.random()).slice(2))
    const input = Object.fromEntries([${given.join(', ')}].filter(([, v]) => v !== null && v !== undefined))
    const response = await fetch(url.replace(/\\/$/, '') + '/v1/run', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
      body: JSON.stringify(${request}),
    })
    const answer = await response.json().catch(() => null)
    if (!response.ok) throw new Error('the node service refused (' + response.status + ') ' + (answer?.message ?? ''))
    if (answer?.status === 'approval_required') {
      throw new Error('this step needs approval: buildaharness-node-service approve ' + answer.approval_id + ', then run again with BUILDAHARNESS_RUN_ID=' + runId)
    }
    if (answer?.status !== 'ok' || !answer.output) throw new Error('the node service gave an answer that cannot be read')
    const updates = Object.fromEntries([${taken.join(', ')}].filter(([f]) => f in answer.output).map(([f, k]) => [k, answer.output[f]]))
    return { ...state, ...updates }`
}
