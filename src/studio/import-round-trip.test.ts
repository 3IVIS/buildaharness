import { describe, it, expect } from 'vitest'
import { useCanvasStore } from '../store'
import { parseDesignFile, exportChecks } from '../design/design-state'
import partsFile from '@buildaharness/nodes/parts.json'

const load = (spec: unknown) => useCanvasStore.getState().loadFlow(spec as never)
const saved = () => useCanvasStore.getState().exportSpec() as unknown as Record<string, unknown> & { edges: Record<string, unknown>[] }

describe('a flow file opened and saved again', () => {
  const base = { spec_version: '1.0.0', id: 'my-flow', nodes: [{ id: 'a', type: 'input' }, { id: 'b', type: 'output' }, { id: 'c', type: 'output' }], edges: [{ type: 'direct', from: 'a', to: 'b' }] }

  it('keeps its version, and gains no runtime hints it did not have', () => {
    load(base)
    expect(saved().spec_version).toBe('1.0.0')
    expect(saved().runtime_hints).toBeUndefined()
  })

  it('keeps a conditional edge that leaves a node which is not a condition', () => {
    const condition = { type: 'expr', expr: 'state.ok' }
    load({ ...base, edges: [{ type: 'conditional', id: 'x', from: 'a', branches: [{ condition, to: 'b' }], default_target: 'c' }] })
    expect(saved().edges).toEqual([expect.objectContaining({ type: 'conditional', from: 'a', default_target: 'c', branches: [expect.objectContaining({ to: 'b', condition: expect.objectContaining(condition) })] })])
  })
})

describe('a design file the screen could not draw', () => {
  it.each(['{"actions":{"check":null}}', '{"actions":[null]}', '{"actions":{"a":{"flow":{"nodes":[null]}}}}', '{"actions":{"a":{"flow":{"edges":[{"from":[1]}]}}}}', '{"decisions":{"d":{"part":3}}}', '{"actions":{"a":{"flow":{"nodes":[{"id":"constructor"}]}}}}'])(
    'is refused with a reason: %s', (text) => {
      expect(parseDesignFile(text)).toMatchObject({ ok: false, message: expect.stringContaining('cannot be opened') })
    })

  it('is never reported as exportable while it has problems', () => {
    expect(exportChecks({} as never, partsFile as never).every((c) => !c.ok)).toBe(true)
  })
})

describe('the shipped flows', () => {
  it('open and save with the same nodes, version and no new settings', async () => {
    const { EXAMPLE_FLOWS } = await import('../spec/examples')
    const shipped = (EXAMPLE_FLOWS as unknown as Record<string, unknown>[]).map((e) => (e.spec ?? e) as Record<string, unknown>).filter((e) => Array.isArray(e.nodes))
    expect(shipped.length).toBeGreaterThan(0)
    for (const spec of shipped) {
      load(spec)
      const out = saved()
      expect(out, String(spec.id)).not.toBeNull()
      expect(out.spec_version).toBe(spec.spec_version ?? out.spec_version)
      expect(out.runtime_hints === undefined, String(spec.id)).toBe(spec.runtime_hints === undefined)
      expect((out.nodes as { id: string }[]).map((n) => n.id).sort()).toEqual((spec.nodes as { id: string }[]).map((n) => n.id).sort())
    }
  })
})
