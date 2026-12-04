import { describe, expect, it } from 'vitest'
import { advisorLayerSurfaces, layerSettingsFromRows, settingDefFromData, settingTableFromData, type LayerRowData } from './setting-table-rows'

describe('setting table from data', () => {
  it('copies the fields the data states and the hooks add', () => {
    const fromEnv = (raw: string) => raw
    const d = settingDefFromData('a', { type: 'string', default: 'x', env: 'E', build_env: 'V', secret: true, hooks: ['from_env'] }, { a: { fromEnv, help: 'h' } })
    expect(d).toMatchObject({ type: 'string', default: 'x', env: 'E', buildEnv: 'V', secret: true, help: 'h', fromEnv })
    expect(d).not.toHaveProperty('integer')
  })
  it('keeps a falsy default and throws when data and hooks disagree', () => {
    expect(settingDefFromData('a', { type: 'boolean', default: false }, {}).default).toBe(false)
    expect(() => settingDefFromData('a', { type: 'string' }, { a: { format: String } })).toThrow('disagree about a: format')
    expect(() => settingDefFromData('a', { type: 'string', hooks: ['from_env'] }, {})).toThrow('from_env')
  })
  it('builds the table in the data order', () => {
    expect(Object.keys(settingTableFromData({ b: { type: 'string' }, a: { type: 'number' } }, {}))).toEqual(['b', 'a'])
  })
})

const rows: LayerRowData[] = [
  { id: 'x', group: 'opt_in', flag: 'F_X', default_on: false, summary: 's', cost: 'c', evidence: 'e', follows: 'y', requires: ['y'] },
  { id: 'y', group: 'floor', flag: 'F_Y', default_on: true, summary: 's', cost: 'c', evidence: 'e', caution: 'careful' },
  { id: 'z', group: 'behaviour', default_on: true, summary: 's', cost: 'c', evidence: 'e' },
]

describe('layer rows', () => {
  it('maps rows and leaves absent fields out', () => {
    const l = layerSettingsFromRows(rows)
    expect(l[0]).toEqual({ id: 'x', group: 'opt_in', flag: 'F_X', defaultOn: false, summary: 's', cost: 'c', evidence: 'e', followsLayer: 'y', requires: ['y'] })
    expect(l[2]).not.toHaveProperty('flag')
    expect(l[1]!.caution).toBe('careful')
  })
  it('derives surfaces only for flagged, non-floor layers the advisor may name', () => {
    const l = layerSettingsFromRows(rows)
    const s = advisorLayerSurfaces(l, { isId: (_id): _id is 'x' | 'y' | 'z' => true, safetyRelevant: new Set(['x']), feedsCorrection: new Set() })
    expect(s.map((x) => x.id)).toEqual(['layer:x'])
    expect(s[0]).toMatchObject({ slot: 'F_X', safetyRelevant: true, feedsCorrectionSignal: false, beacon: { kind: 'layer_fired', layerId: 'x' } })
    expect(advisorLayerSurfaces(l, { isId: (_id): _id is 'q' => false, safetyRelevant: new Set(), feedsCorrection: new Set() })).toEqual([])
  })
})
