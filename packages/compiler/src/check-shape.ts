// The Python compilers raise on input they cannot read (a node without an id, a string where an object belongs).
// The TypeScript ones would carry on and write broken code, so they check first.
import type { RawSpec } from './types.js'

export class SpecError extends Error {
  override name = 'SpecError'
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
    if (node['type'] === 'registered_node') {
      throw new SpecError(
        `node '${node['id']}': registered_node cannot be exported yet (no support in LangGraph, CrewAI, Mastra or Microsoft Agent Framework)`,
      )
    }
  }
  for (const key of ['state_schema', 'tools', 'memory_stores', 'model_defaults', 'flow_config'] as const) {
    if (spec[key] !== undefined && spec[key] !== null && !isObject(spec[key])) throw new SpecError(`spec.${key} must be an object`)
  }
  if (spec['agents'] !== undefined && !(Array.isArray(spec['agents']) && spec['agents'].every(isObject))) {
    throw new SpecError('spec.agents must be an array of objects')
  }
}
