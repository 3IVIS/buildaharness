// The nodes a surface or a compiler knows, by id and version, and the manifest that describes them as plain data.
import { zodToJsonSchema } from 'zod-to-json-schema'
import { z } from 'zod'
import type { NodeDeclaration, NodeFunction, ObjectSchema, PortName } from './contract'

export interface NodeRegistry {
  get(id: string, version: number): NodeFunction | undefined
  versions(id: string): number[]
  /** Ordered by id, then version. */
  list(): NodeFunction[]
}

export function createRegistry(nodes: NodeFunction<any, any, any>[]): NodeRegistry {
  const byRef = new Map<string, NodeFunction>()
  for (const node of nodes) {
    if (byRef.has(node.ref)) throw new Error(`node ${node.ref} is registered twice`)
    byRef.set(node.ref, node)
  }
  const list = [...byRef.values()].sort((a, b) => (a.spec.id === b.spec.id ? a.spec.version - b.spec.version : a.spec.id < b.spec.id ? -1 : 1))
  return {
    get: (id, version) => byRef.get(`${id}@${version}`),
    versions: (id) => list.filter((n) => n.spec.id === id).map((n) => n.spec.version),
    list: () => [...list],
  }
}

export type JsonSchema = {
  type?: string | string[]
  properties?: Record<string, JsonSchema>
  required?: string[]
  anyOf?: JsonSchema[]
  [key: string]: unknown
}

export function jsonSchemaOf(schema: ObjectSchema | z.ZodTypeAny): JsonSchema {
  const { $schema: _, ...rest } = zodToJsonSchema(schema, { $refStrategy: 'none' }) as Record<string, unknown>
  return rest as JsonSchema
}

export interface ManifestEntry extends NodeDeclaration {
  input: JsonSchema
  output: JsonSchema
  config: JsonSchema
  failure: 'closed' | 'open' | 'ask'
  ports: PortName[]
}

export interface Manifest {
  manifestVersion: 1
  nodes: ManifestEntry[]
}

/** Everything the canvas and the compilers need to know about a node, without running TypeScript. */
export function buildManifest(registry: NodeRegistry): Manifest {
  const nodes = registry.list().map(({ spec }): ManifestEntry => ({
    id: spec.id,
    version: spec.version,
    description: spec.description,
    kind: spec.kind,
    input: jsonSchemaOf(spec.input),
    output: jsonSchemaOf(spec.output),
    config: jsonSchemaOf(spec.config ?? z.object({})),
    effects: spec.effects,
    approval: spec.approval,
    failure: spec.failure,
    budget: spec.budget,
    events: spec.events,
    ports: spec.ports,
    prompts: spec.prompts ?? {},
    ...(spec.answer ? { answer: spec.answer } : {}),
    settings: spec.settings ?? {},
    trust: spec.trust ?? {},
    support: spec.support,
  }))
  return { manifestVersion: 1, nodes }
}
