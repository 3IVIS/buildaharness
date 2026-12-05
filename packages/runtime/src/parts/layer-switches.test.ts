import { describe, expect, it } from 'vitest'
import { createLayerSwitches, LayerSettingError, type LayerRowBase } from './layer-switches'

const rows: LayerRowBase[] = [
  { id: 'a', group: 'on', flag: 'F_A', defaultOn: true, summary: 'A does a', cost: 'free', evidence: 'none' },
  { id: 'b', group: 'on', flag: 'F_B', defaultOn: false, summary: 'B', cost: 'x', evidence: 'y', requires: ['a'], caution: 'careful' },
  { id: 'c', group: 'floor', defaultOn: true, summary: 'C', cost: 'x', evidence: 'y', caution: 'locked' },
  { id: 'd', group: 'floor', defaultOn: true, summary: 'D', cost: 'x', evidence: 'y', followsLayer: 'a' },
]
const sw = createLayerSwitches(rows, { sections: [['on', 'Switches'], ['floor', 'Floor']], footer: ['* follows a', 'Change with: /l'], listHint: 'Run /l.' })

describe('layer switches', () => {
  it('reads defaults, saved choices, pins and followers', () => {
    const a = sw.findLayer('a')!
    expect(sw.effectiveState(a, undefined, new Set(), {})).toBe(true)
    expect(sw.effectiveState(a, { a: false }, new Set(), {})).toBe(false)
    expect(sw.effectiveState(a, { a: true }, new Set(['a']), { F_A: 'banana' })).toBe(true)
    expect(sw.effectiveState(a, { a: true }, new Set(['a']), { F_A: 'off' })).toBe(false)
    expect(sw.effectiveState(sw.findLayer('d')!, { a: false }, new Set(), {})).toBe(false)
    expect(sw.followersOf(a).map((l) => l.id)).toEqual(['d'])
  })
  it('writes choices into an env, is idempotent and leaves an operator value alone', () => {
    const env: Record<string, string | undefined> = { F_B: '1' }
    expect([...sw.applyLayerSettings({ a: false, b: false }, env).pinned]).toEqual(['b'])
    expect(env).toEqual({ F_A: '0', F_B: '1' })
    sw.applyLayerSettings({}, env)
    expect(env).toEqual({ F_B: '1' })
  })
  it('reports an unmet requirement and refuses bad changes', () => {
    expect(sw.layerWarnings({ a: false, b: true }, new Set(), {})).toEqual(['"b" is on but does nothing while "a" is off.'])
    expect(() => sw.withLayerChoice({}, 'zz', true)).toThrow('Unknown layer "zz". Run /l.')
    expect(() => sw.withLayerChoice({}, 'c', false)).toThrow(LayerSettingError)
    expect(() => sw.withLayerChoice({}, 'd', false)).toThrow('follows "a"')
    expect(sw.withLayerChoice({ a: false }, 'a', undefined)).toEqual({})
    expect(sw.sanitizeLayerChoices({ a: true, c: true, zz: true, b: 'x' })).toEqual({ a: true })
  })
  it('lists groups with marks, notes and the footer', () => {
    const text = sw.formatLayerListing({ a: false, b: true }, new Set(), {})
    expect(text.split('\n')[0]).toBe('Switches')
    expect(text).toContain('b                        on     B  (changed)')
    expect(text).toContain('needs: a')
    expect(text).toContain('caution: careful')
    expect(text).toContain('locked')
    expect(text.endsWith('* follows a\nChange with: /l')).toBe(true)
  })
})
