import { describe, expect, it } from 'vitest'
import { forwardLayerActivity, harnessOptionsBuilder, layerLine, type LayerEvent } from './harness-options'

interface Opts { steps: number; skip?: true; hook?: (x: string) => string; extra?: number; other?: string }
const o = harnessOptionsBuilder<Opts>()

describe('harnessOptionsBuilder', () => {
  it('flags: a table of switches, each true while on and present as undefined while off, in table order', () => {
    const out = o.assemble([o.set('steps', 1), ...o.flags([['skip', true], ['other', 0 as unknown]])])
    expect(out).toEqual({ steps: 1, skip: true, other: undefined })
    expect(Object.keys(out)).toEqual(['steps', 'skip', 'other'])
  })
  it('keeps the keys in the order of the entries, a later entry for a key winning', () => {
    expect(Object.keys(o.assemble([o.set('other', 'a'), o.set('steps', 1), o.set('other', 'b')]))).toEqual(['other', 'steps'])
    expect(o.assemble([o.set('other', 'a'), o.set('steps', 1), o.set('other', 'b')]).other).toBe('b')
  })
  it('leaves a gated key present with undefined while off, and never builds the hook', () => {
    let built = 0
    const off = o.assemble([o.set('steps', 1), o.gated('hook', false, () => { built++; return (x) => x })])
    expect('hook' in off).toBe(true)
    expect(off.hook).toBeUndefined()
    expect(built).toBe(0)
    const on = o.assemble([o.set('steps', 1), o.gated('hook', 'yes', () => { built++; return (x) => x.toUpperCase() })])
    expect(on.hook?.('a')).toBe('A')
    expect(built).toBe(1)
  })
  it('a flag is true while on and present-undefined while off', () => {
    expect(o.assemble([o.set('steps', 1), o.flag('skip', 1)]).skip).toBe(true)
    const off = o.assemble([o.set('steps', 1), o.flag('skip', 0)])
    expect('skip' in off).toBe(true)
    expect(off.skip).toBeUndefined()
  })
  it('a group adds its keys only while on, and builds them only then', () => {
    let built = 0
    const off = o.assemble([o.set('steps', 1), o.group(undefined, () => { built++; return { extra: 2 } })])
    expect('extra' in off).toBe(false)
    expect(built).toBe(0)
    expect(o.assemble([o.set('steps', 1), o.group(true, () => ({ extra: 2, other: 'x' }))])).toEqual({ steps: 1, extra: 2, other: 'x' })
  })
})

describe('layer report forwarding', () => {
  it('passes a report on as a layer_activity event, and does nothing without a channel', () => {
    const seen: LayerEvent[] = []
    forwardLayerActivity<LayerEvent>((e) => seen.push(e))({ layer: 'verification', fired: true, reason: 'checked' })
    expect(seen).toEqual([{ kind: 'layer_activity', layer: 'verification', fired: true, reason: 'checked' }])
    expect(() => forwardLayerActivity(undefined)({ layer: 'x', fired: false, reason: 'y' })).not.toThrow()
  })
  it('cuts a named layer\'s line to the length given', () => {
    expect(layerLine('supervisor', true, 'x'.repeat(300)).reason).toHaveLength(200)
    expect(layerLine('supervisor', false, 'abcdef', 3)).toEqual({ kind: 'layer_activity', layer: 'supervisor', fired: false, reason: 'abc' })
  })
})
