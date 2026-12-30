/**
 * JSON Schema from a zod schema, in the shape this repo publishes (draft-07, the shape `zod-to-json-schema` wrote under zod 3):
 *
 * - a field with a default is not required;
 * - an object refuses unknown keys (`additionalProperties: false`) unless its zod schema keeps them;
 * - nothing that zod 4 adds on its own: safe-integer bounds on `.int()`, `propertyNames` of a plain string record;
 * - a union of plain types or of literals is written as one `type` list or `enum`.
 *
 * `zod-to-json-schema` reads only zod 3 internals: given a zod 4 schema it returns `{}` without an error.
 */
import { z } from 'zod'

type Json = Record<string, unknown>

const PLAIN = new Set(['string', 'number', 'integer', 'boolean', 'null'])

export function toJsonSchema(schema: z.core.$ZodType): Json {
  const { $schema: _, ...out } = z.toJSONSchema(schema, {
    target: 'draft-7',
    io: 'input',
    unrepresentable: 'any',
    reused: 'inline',
    override: ({ zodSchema, jsonSchema }) => {
      const def = zodSchema._zod.def as { type: string; catchall?: unknown }
      const node = jsonSchema as Json
      if (def.type === 'object' && !def.catchall) node['additionalProperties'] = false
      if (node['minimum'] === Number.MIN_SAFE_INTEGER) delete node['minimum']
      if (node['maximum'] === Number.MAX_SAFE_INTEGER) delete node['maximum']
      // zod 4 names its string checks (`includes`, `starts_with`, ...) as a format; those are not JSON Schema formats
      if (['includes', 'starts_with', 'ends_with'].includes(node['format'] as string)) delete node['format']
      // a discriminated union: zod 4 writes `oneOf`
      if (node['oneOf']) {
        node['anyOf'] = node['oneOf']
        delete node['oneOf']
      }
      collapse(node)
    },
  }) as Json
  return bareKeys(out) as Json
}

/**
 * A record's key schema says `type: string`, which every JSON key is. Done on a copy of the finished schema: zod shares one
 * object between a schema used as a key and as a value.
 */
function bareKeys(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(bareKeys)
  if (!node || typeof node !== 'object') return node
  const out = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, bareKeys(v)])) as Json
  const names = out['propertyNames'] as Json | undefined
  if (out['type'] === 'object' && names?.['type'] === 'string') {
    const { type: _, ...rest } = names
    if (Object.keys(rest).length) out['propertyNames'] = rest
    else delete out['propertyNames']
  }
  return out
}

/** `anyOf` of bare types becomes `type: [...]`; of literals of one type, `enum`. */
function collapse(node: Json): void {
  const members = node['anyOf'] as Json[] | undefined
  if (!members?.length) return
  const bare = members.every((m) => Object.keys(m).length === 1 && PLAIN.has(m['type'] as string))
  const literal = members.every((m) => Object.keys(m).every((k) => k === 'type' || k === 'const') && 'const' in m && m['type'] === members[0]!['type'])
  if (!bare && !literal) return
  delete node['anyOf']
  if (bare) node['type'] = members.map((m) => m['type'])
  else Object.assign(node, { type: members[0]!['type'], enum: members.map((m) => m['const']) })
}
