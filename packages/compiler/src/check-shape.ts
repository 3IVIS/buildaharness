// The Python compilers raise on input they cannot read (a node without an id, a string where an object belongs).
// The TypeScript ones would carry on and write broken code, so they check first.
import type { RawSpec } from './types.js'

export class SpecError extends Error {
  override name: string = 'SpecError'
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export function checkShape(spec: RawSpec): void {
  if (!isObject(spec)) throw new SpecError('spec must be an object')
  for (const key of ['nodes', 'edges'] as const) {
    if (spec[key] === undefined) continue
    const list = spec[key]
    if (!Array.isArray(list) || !list.every(isObject)) throw new SpecError(`spec.${key} must be an array of objects`)
  }
  for (const node of (spec.nodes ?? []) as Record<string, unknown>[]) {
    if (typeof node['id'] !== 'string' || typeof node['type'] !== 'string') throw new SpecError('every node needs a string id and type')
  }
  for (const key of ['state_schema', 'tools', 'memory_stores', 'model_defaults', 'flow_config'] as const) {
    if (spec[key] !== undefined && spec[key] !== null && !isObject(spec[key])) throw new SpecError(`spec.${key} must be an object`)
  }
  if (spec['agents'] !== undefined && !(Array.isArray(spec['agents']) && spec['agents'].every(isObject))) {
    throw new SpecError('spec.agents must be an array of objects')
  }
}

/**
 * The generated Python names a step after its id. Two ids that give one name would silently replace a step, so an approval step
 * could disappear: such a flow is refused.
 */
export function checkDistinctNames(spec: RawSpec, name: (id: unknown) => string): void {
  const seen = new Map<string, unknown>()
  for (const node of (spec.nodes ?? []) as Record<string, unknown>[]) {
    const made = name(node['id'])
    if (seen.has(made) && seen.get(made) !== node['id']) throw new SpecError(`the node ids '${String(seen.get(made))}' and '${String(node['id'])}' give the same name '${made}' in the generated code: rename one`)
    seen.set(made, node['id'])
  }
}

/** Whether the node's agent can call anything: only then is there a tool call for `tool_approval: human` to hold. */
export function agentHasTools(spec: RawSpec, config: unknown): boolean {
  const cfg = isObject(config) ? config : {}
  const agent = (Array.isArray(spec['agents']) ? spec['agents'] : []).find((a) => isObject(a) && a['id'] === cfg['agent_ref']) as Record<string, unknown> | undefined
  const some = (v: unknown): boolean => Array.isArray(v) && v.length > 0
  return some(agent?.['tools']) || some(cfg['tools'])
}
