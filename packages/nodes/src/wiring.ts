// Checks how a flow wires its registered nodes against what they declare, before anything runs.
//
// A state key a node reads has to be known: declared in state_schema, named by an input node's output_schema, or written
// by an earlier registered node. Keys written by other node types are declared in state_schema.
import { z } from 'zod'
import { describeZodError } from './node'
import { jsonSchemaOf, type JsonSchema, type NodeRegistry } from './registry'

type Obj = Record<string, any>
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)

const withoutPrefix = (text: string, prefixes: string[]): string => {
  const prefix = prefixes.find((p) => text.startsWith(p))
  return prefix ? text.slice(prefix.length) : text
}

/** The JSON types a schema allows, or undefined when it does not say. */
function typesOf(schema: JsonSchema | undefined): string[] | undefined {
  if (!schema) return undefined
  if (typeof schema.type === 'string') return [schema.type]
  if (Array.isArray(schema.type)) return schema.type
  if (!schema.anyOf) return undefined
  const options = schema.anyOf.map(typesOf)
  return options.every(Boolean) ? [...new Set(options.flatMap((o) => o!))] : undefined
}

/** True unless both say what they hold and some source type is one the target does not take. */
function fits(source: JsonSchema | undefined, target: JsonSchema | undefined): boolean {
  const from = typesOf(source)
  const to = typesOf(target)
  if (!from || !to) return true
  return from.every((t) => to.includes(t) || (t === 'integer' && to.includes('number')))
}

const named = (schema: JsonSchema | undefined) => typesOf(schema)?.join(' or ') ?? 'any'

/** For each node id, the ids that can run before it. */
function ancestors(edges: Obj[]): (id: string) => Set<string> {
  const before = new Map<string, string[]>()
  const link = (from: string, to: string) => before.set(to, [...(before.get(to) ?? []), from])
  for (const edge of edges) {
    if (edge.type === 'conditional') {
      for (const branch of edge.branches ?? []) link(edge.from, branch.to)
      link(edge.from, edge.default_target)
    } else link(edge.from, edge.to)
  }
  return (id) => {
    const seen = new Set<string>()
    const queue = [...(before.get(id) ?? [])]
    while (queue.length) {
      const next = queue.pop()!
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(...(before.get(next) ?? []))
    }
    return seen
  }
}

/** The state keys a registered node writes, with the schema of what goes into each. */
function writes(node: Obj, output: JsonSchema): [key: string, source: string, schema: JsonSchema | undefined][] {
  if (!isObject(node.output_map)) return [[node.id, 'result', output]]
  return Object.entries(node.output_map).map(([source, target]) => {
    const field = withoutPrefix(source, ['$.state.', '$.subgraph.', '$.'])
    const schema = field === 'result' && !output.properties?.result ? output : output.properties?.[field.split('.')[0]!]
    return [withoutPrefix(String(target), ['$.state.', '$.']), field, field.includes('.') ? undefined : schema]
  })
}

/** What is wrong with a flow's registered nodes, one sentence each; empty when nothing is. */
export function validateFlow(spec: unknown, registry: NodeRegistry): string[] {
  if (!isObject(spec) || !Array.isArray(spec.nodes)) return ['the flow has no nodes']
  const nodes = spec.nodes.filter(isObject)
  const problems: string[] = []

  const declared = new Map<string, JsonSchema>(Object.entries((spec.state_schema?.properties ?? {}) as Record<string, JsonSchema>))
  const triggered = new Map<string, JsonSchema>()
  for (const node of nodes.filter((n) => n.type === 'input')) {
    for (const [key, schema] of Object.entries((node.output_schema?.properties ?? {}) as Record<string, JsonSchema>)) triggered.set(key, schema)
  }

  const found = nodes
    .filter((n) => n.type === 'registered_node')
    .flatMap((node) => {
      const at = `node "${node.id}"`
      if (typeof node.node_id !== 'string' || !Number.isInteger(node.node_version)) {
        problems.push(`${at}: needs node_id (text) and node_version (whole number)`)
        return []
      }
      const registered = registry.get(node.node_id, node.node_version)
      if (!registered) {
        const versions = registry.versions(node.node_id)
        const hint = versions.length ? `registered versions of it: ${versions.join(', ')}` : 'no node of that id is registered'
        problems.push(`${at}: there is no node "${node.node_id}" version ${node.node_version} (${hint})`)
        return []
      }
      // the runtime loads a node the schema rejects as it is, so the shape of the maps is checked here too
      for (const map of ['input_map', 'output_map'] as const) {
        const value: unknown = node[map]
        if (value !== undefined && !(isObject(value) && Object.values(value).every((v) => typeof v === 'string'))) {
          problems.push(`${at}: ${map} must map names to text`)
          return []
        }
      }
      const { spec: declaration } = registered
      return[{ node, at, ref: registered.ref, declaration, input: jsonSchemaOf(declaration.input), output: jsonSchemaOf(declaration.output) }]
    })

  const before = ancestors(Array.isArray(spec.edges) ? spec.edges.filter(isObject) : [])

  for (const { node, at, ref, declaration, input, output } of found) {
    const config = (declaration.config ?? z.object({})).safeParse(node.config ?? {})
    if (!config.success) problems.push(`${at}: config does not fit ${ref} (${describeZodError(config.error)})`)

    const earlier = before(node.id)
    const written = new Map<string, JsonSchema | undefined>()
    for (const other of found) {
      if (!earlier.has(other.node.id) || other.node.id === node.id) continue
      for (const [key, , schema] of writes(other.node, other.output)) written.set(key, schema)
    }
    const known = (key: string) => written.has(key) || declared.has(key) || triggered.has(key)

    const fields = input.properties ?? {}
    const map: Obj = isObject(node.input_map) ? node.input_map : {}
    for (const field of input.required ?? []) {
      if (!(field in map)) problems.push(`${at}: ${ref} requires input "${field}", which input_map does not supply`)
    }
    for (const [field, expr] of Object.entries(map)) {
      if (!(field in fields)) {
        problems.push(`${at}: ${ref} has no input "${field}" (it takes: ${Object.keys(fields).join(', ') || 'nothing'})`)
        continue
      }
      if (typeof expr !== 'string' || !(expr.startsWith('$.state.') || expr.startsWith('$.'))) {
        problems.push(`${at}: input "${field}" must be a state reference such as $.state.name; constants belong in config`)
        continue
      }
      const [key, ...rest] = withoutPrefix(expr, ['$.state.', '$.']).split('.') as [string, ...string[]]
      if (!known(key)) {
        problems.push(`${at}: input "${field}" reads ${expr}, but "${key}" is not in state_schema, not an input of the flow and not written by an earlier node`)
        continue
      }
      const source = written.get(key) ?? declared.get(key) ?? triggered.get(key)
      if (!rest.length && !fits(source, fields[field])) {
        problems.push(`${at}: input "${field}" of ${ref} takes ${named(fields[field])}, but ${expr} holds ${named(source)}`)
      }
    }

    const results = output.properties ?? {}
    for (const [key, field, schema] of writes(node, output)) {
      if (field !== 'result' && !(field.split('.')[0]! in results)) {
        problems.push(`${at}: ${ref} has no output "${field}" (it gives: ${Object.keys(results).join(', ') || 'nothing'})`)
      } else if (!fits(schema, declared.get(key))) {
        problems.push(`${at}: writes ${named(schema)} to "${key}", which state_schema declares as ${named(declared.get(key))}`)
      }
    }
  }
  return problems
}
