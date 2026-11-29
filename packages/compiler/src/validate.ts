// The checks a spec passes before it is compiled or stored: structure, harness settings, the fn_ref allowlist, and
// the code generation rules. Ported from adapter/validate.py; the messages are the same because the API shows them.
import { prepareForCodegen, UnsafeSpecError } from './codegen-guard.js'
import { get, repr, str, truthy } from './python.js'
import type { RawSpec } from './types.js'

export class SpecValidationError extends Error {
  override name = 'SpecValidationError'
  readonly status = 400
}

const fail = (detail: string) => new SpecValidationError(detail)
const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v)

// A module, package or path reference with at most one colon: 'module.path:function', '@scope/pkg/export',
// './path:fn'. No shell characters, no '../' at the start.
const SAFE = '[@A-Za-z0-9/._~-]'
const FN_REF_NO_COLON = new RegExp(`^(?!\\.\\./)${SAFE}+$`)
const FN_REF_ONE_COLON = new RegExp(`^(?!\\.\\./)${SAFE}+:${SAFE}+$`)

export function checkFnRef(value: unknown, label: string): void {
  if (!truthy(value)) return
  if (typeof value === 'string' && (FN_REF_NO_COLON.test(value) || FN_REF_ONE_COLON.test(value))) return
  throw fail(
    `Invalid ${label}: ${repr(value)}. fn_ref must be a safe module/package reference with at most one colon: ` +
      "Python 'module.path:function', npm '@scope/pkg/export', or local './path:fn'. " +
      'Shell special characters, path traversal (../), and multiple colons are not allowed.',
  )
}

const SUPPORTED_VERSIONS = ['0.2.0', '1.0.0']
const HARNESS_TYPES = new Set(
  'world_model hypothesis_set gather_evidence apply_tool_reliability update_world_model control_state task_graph_node verification_gate recovery_node evidence_store_node process_concept experience_store_node reviewer_pass'.split(' '),
)
const EVIDENCE_TYPES = ['OBSERVATION', 'INFERENCE', 'SYSTEM_ERROR']
const RELIABILITY_CLASSES = ['HIGH', 'MEDIUM', 'LOW']
const APPLY_TO_VALUES = ['inferences_only', 'all']
const INTEGRATION_MODES = ['observations_only', 'infer_beliefs']
const DISPLAY_MODES = ['summary', 'expanded']
const VERIFICATION_LAYERS = ['syntax', 'unit', 'integration', 'consistency', 'requirements', 'assumptions', 'goal_correctness', 'evidence_sufficiency', 'output_contract_partial']
const RECOVERY_STRATEGIES = ['DIRECT_EDIT', 'TRACE_EXEC', 'BROADER_SEARCH', 'REIMPLEMENT', 'MINIMAL_FIX', 'ESCALATE', 'REGROUND_TO_AGREEMENT', 'REFRAME_QUESTION', 'HOLD_SPACE', 'COMPRESS_STAGE']

const sorted = (values: unknown[]) => repr([...values].sort())
const positiveInteger = (v: unknown) => (typeof v === 'boolean' ? v : Number.isInteger(v) && (v as number) >= 1)
const nonEmptyString = (v: unknown) => typeof v === 'string' && v.trim() !== ''

/** Node types whose positive-integer display setting is checked: setting name and default. */
const COUNT_SETTINGS: Record<string, [string, number]> = {
  hypothesis_set: ['max_hypotheses_shown', 5],
  task_graph_node: ['max_tasks_shown', 20],
  evidence_store_node: ['max_evidence_shown', 20],
}

function validateHarnessNode(node: Record<string, any>): void {
  const type = node['type']
  const config: Record<string, any> = truthy(node['harness_config']) ? node['harness_config'] : {}
  const where = `${type} node '${str(node['id'] ?? null)}': `
  const oneOf = (setting: string, value: unknown, allowed: string[], suffix = '') => {
    if (!allowed.includes(value as string)) throw fail(`${where}harness_config.${setting} must be one of ${sorted(allowed)}${suffix}, got ${repr(value)}`)
  }
  const positive = (setting: string, fallback: number) => {
    if (!positiveInteger(get(config, setting, fallback))) throw fail(`${where}harness_config.${setting} must be a positive integer`)
  }
  if (type === 'gather_evidence') {
    if (!nonEmptyString(config['source_tool'])) throw fail(`${where}harness_config.source_tool must be a non-empty string`)
    oneOf('evidence_type', config['evidence_type'] ?? null, EVIDENCE_TYPES)
    const override = config['reliability_override'] ?? null
    if (override !== null) oneOf('reliability_override', override, RELIABILITY_CLASSES, ' or null/absent')
  } else if (type === 'apply_tool_reliability') {
    oneOf('apply_to', get(config, 'apply_to', 'inferences_only'), APPLY_TO_VALUES)
  } else if (type === 'update_world_model') {
    oneOf('integration_mode', get(config, 'integration_mode', 'observations_only'), INTEGRATION_MODES)
    oneOf('reliability_threshold', get(config, 'reliability_threshold', 'HIGH'), RELIABILITY_CLASSES)
  } else if (type === 'world_model') {
    oneOf('display_mode', get(config, 'display_mode', 'summary'), DISPLAY_MODES)
    positive('max_beliefs_shown', 10)
  } else if (type in COUNT_SETTINGS && Object.prototype.hasOwnProperty.call(COUNT_SETTINGS, type)) {
    positive(...(COUNT_SETTINGS[type] as [string, number]))
  } else if (type === 'verification_gate') {
    const layers = config['enabled_layers'] ?? null
    if (layers !== null) {
      if (!Array.isArray(layers)) throw fail(`${where}harness_config.enabled_layers must be a list`)
      const invalid = layers.filter((l) => !VERIFICATION_LAYERS.includes(l))
      if (invalid.length) throw fail(`${where}harness_config.enabled_layers contains unknown layers: ${sorted(invalid)}. Valid layers: ${sorted(VERIFICATION_LAYERS)}`)
    }
  } else if (type === 'recovery_node') {
    const order = config['strategy_order_override'] ?? null
    if (order !== null) {
      if (!Array.isArray(order) || order.length === 0) throw fail(`${where}harness_config.strategy_order_override must be a non-empty list`)
      const invalid = order.filter((s) => !RECOVERY_STRATEGIES.includes(s))
      if (invalid.length) {
        throw fail(`${where}harness_config.strategy_order_override contains unknown strategies: ${sorted(invalid)}. Valid strategies: ${sorted(RECOVERY_STRATEGIES)}`)
      }
    }
  } else if (type === 'process_concept') {
    const concept = config['concept_id'] ?? null
    if (concept !== null && !nonEmptyString(concept)) throw fail(`${where}harness_config.concept_id must be a non-empty string when present`)
  }
}

function validateFnRefs(spec: Record<string, any>): void {
  for (const node of spec['nodes']) {
    if (!isObject(node)) continue
    const type = node['type']
    const at = (name: string) => `node '${str(node['id'] ?? null)}' ${name}`
    if (type === 'transform' && node['mode'] === 'fn_ref') checkFnRef(get(node, 'fn_ref', ''), at('fn_ref'))
    if (type === 'parallel_join' && node['join_reducer'] === 'fn_ref') checkFnRef(get(node, 'join_fn_ref', ''), at('join_fn_ref'))
    if (type === 'condition') {
      const branches = get<unknown>(node, 'branches', [])
      if (!Array.isArray(branches) || !branches.every(isObject)) throw fail(`${at('branches')} must be a list of objects`)
      for (const branch of branches) {
        const condition = get<any>(branch, 'condition', {})
        if (isObject(condition) && condition['type'] === 'fn_ref') checkFnRef(get(condition, 'fn_ref', ''), at('branch condition fn_ref'))
      }
    }
    if (type === 'agent_debate') {
      const config = get<any>(node, 'config', {})
      if (isObject(config) && truthy(config['speaker_selection_fn_ref'])) checkFnRef(get(config, 'speaker_selection_fn_ref', ''), at('speaker_selection_fn_ref'))
    }
    if (type === 'tool_invoke') {
      const tools = get<any>(spec, 'tools', {})
      const toolId = get(node, 'tool_id', '')
      const tool = isObject(tools) ? get<any>(tools, str(toolId), {}) : {}
      if (isObject(tool)) checkFnRef(get(tool, 'tool_ref', ''), `tool '${str(toolId)}' tool_ref`)
    }
  }
}

/** Throws SpecValidationError for a spec that must not be compiled or stored. */
export function validateSpec(spec: unknown): asserts spec is RawSpec {
  if (!isObject(spec)) throw fail('spec must be a JSON object')
  if (!Array.isArray(spec['nodes']) || spec['nodes'].length === 0) throw fail('spec.nodes must be a non-empty array')
  if (!Array.isArray(spec['edges'])) throw fail('spec.edges must be an array')
  const version = spec['spec_version'] ?? null
  if (!SUPPORTED_VERSIONS.includes(version)) throw fail(`Unsupported spec_version '${str(version)}'. Expected one of: ${repr(SUPPORTED_VERSIONS)}.`)
  const types = new Set(spec['nodes'].filter(isObject).map((n) => n['type']))
  if (!types.has('input')) throw fail('spec.nodes must contain at least one input node')
  if (!types.has('output')) throw fail('spec.nodes must contain at least one output node')

  const harness = [...types].filter((t) => HARNESS_TYPES.has(t))
  const meta: Record<string, any> = truthy(spec['harness_meta']) ? spec['harness_meta'] : {}
  if (harness.length) {
    if (!truthy(meta['enabled'])) {
      throw fail(
        `Harness node type(s) ${sorted(harness)} found in spec but harness_meta.enabled is false (or harness_meta is absent). ` +
          'Set harness_meta.enabled: true to use harness nodes.',
      )
    }
    for (const node of spec['nodes']) if (isObject(node)) validateHarnessNode(node)
    const concept = meta['process_concept_id'] ?? null
    if (concept !== null && !nonEmptyString(concept)) throw fail(`harness_meta.process_concept_id must be a non-empty string when present, got ${repr(concept)}`)
  }
  validateFnRefs(spec)
  try {
    prepareForCodegen(spec as RawSpec)
  } catch (error) {
    if (error instanceof UnsafeSpecError) throw fail(error.message)
    throw error
  }
}
