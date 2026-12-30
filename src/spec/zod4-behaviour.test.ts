// What the move from zod 3 to zod 4 would have changed without saying so, held to the zod 3 behaviour (or, where it could not
// be, to the behaviour chosen).
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseFlowSpec } from '@buildaharness/flow-spec'
import { validateDesignShape } from '@buildaharness/flow-spec/design'
import { toJsonSchema } from '@buildaharness/flow-spec/json-schema'

const flow = {
  spec_version: '1.0.0',
  id: 'zod-four',
  state_schema: { type: 'object', properties: { a: { type: 'string' } } },
  nodes: [
    { id: 'in', type: 'input', output_schema: {} },
    { id: 'join', type: 'parallel_join' },
    { id: 'out', type: 'output' },
  ],
  edges: [{ type: 'direct', from: 'in', to: 'out' }],
  tools: { t: { tool_ref: './t.ts' } },
}

describe('a default behind `.optional()`', () => {
  it('is not filled in: a saved flow gains no keys', () => {
    const r = parseFlowSpec(flow)
    expect(r.success).toBe(true)
    expect(r.data).toEqual(flow)
  })

  it('is still named in the JSON Schema', () => {
    expect(toJsonSchema(z.object({ a: z.string().optional().meta({ default: 'x' }) }))).toMatchObject({
      properties: { a: { type: 'string', default: 'x' } },
      additionalProperties: false,
    })
  })
})

describe('the published JSON Schema shape', () => {
  it('leaves a defaulted field optional, refuses unknown keys, and adds no integer bounds or key types', () => {
    const schema = z.object({
      n: z.number().int(),
      d: z.string().default('x'),
      r: z.record(z.string(), z.unknown()),
      u: z.discriminatedUnion('k', [z.object({ k: z.literal('a') }), z.object({ k: z.literal('b') })]),
      open: z.looseObject({}),
    })
    expect(toJsonSchema(schema)).toEqual({
      type: 'object',
      properties: {
        n: { type: 'integer' },
        d: { type: 'string', default: 'x' },
        r: { type: 'object', additionalProperties: {} },
        u: {
          anyOf: [
            { type: 'object', properties: { k: { type: 'string', const: 'a' } }, required: ['k'], additionalProperties: false },
            { type: 'object', properties: { k: { type: 'string', const: 'b' } }, required: ['k'], additionalProperties: false },
          ],
        },
        open: { type: 'object', properties: {}, additionalProperties: {} },
      },
      required: ['n', 'r', 'u', 'open'],
      additionalProperties: false,
    })
  })
})

describe('the reasons a design is refused', () => {
  const reasons = (raw: unknown): string[] => {
    const r = validateDesignShape(raw)
    return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`)
  }
  const design = { design_version: '0.1', identity: { id: 'a-b', name: 'A', version: '1.0.0', envPrefix: 'A' }, settings: {}, actions: {} }

  it('says a missing field is required', () => {
    expect(reasons({ ...design, identity: { id: 'a-b', version: '1.0.0', envPrefix: 'A' } })).toContain('identity.name: is required')
  })

  it('says why the key of a record is refused, not only that it is', () => {
    const found = reasons({ ...design, settings: { 'not a name': { type: 'string', default: '' } } })
    expect(found.some((r) => r.startsWith('settings.not a name: ') && !r.includes('Invalid key in record'))).toBe(true)
  })
})

describe('what zod 4 does differently and this repository accepts', () => {
  it('refuses Infinity and integers beyond the safe range', () => {
    expect(z.number().safeParse(Number.POSITIVE_INFINITY).success).toBe(false)
    expect(z.number().int().safeParse(1e20).success).toBe(false)
  })

  it('trims the spaces around a URL', () => {
    const r = parseFlowSpec({ ...flow, tools: { t: { tool_ref: './t.ts', mcp_server_url: '  https://example.com/mcp  ' } } })
    expect(r.data?.tools?.['t']?.mcp_server_url).toBe('https://example.com/mcp')
  })
})
