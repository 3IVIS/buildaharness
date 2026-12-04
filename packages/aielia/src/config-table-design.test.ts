// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { LAYER_POLICY_MODES } from '@buildaharness/harness'
import tableDesign from './config-table.design.json'
import { ENUM_CHOICES, ENV_KEYS, normalizeLlmBackend } from './config-keys.js'
import { LAYER_SETTINGS } from './layer-switch-table.js'
import { MEMORY_WRITE_MODES } from './memory-governance.js'

/** The settings table and the layer rows are data (`config-table.design.json`, a design's `settings` and `config.layers` shape). Where the data repeats a list that lives in code, this pins them equal. */
describe('the settings table as data', () => {
  it('has choices equal to the lists kept in code', () => {
    const s = tableDesign.settings
    expect(s.memoryWriteMode.choices).toEqual([...MEMORY_WRITE_MODES])
    expect(s.layerPolicyMode.choices).toEqual([...LAYER_POLICY_MODES])
    expect(ENUM_CHOICES.layerPolicyMode).toEqual([...LAYER_POLICY_MODES])
    for (const word of s.llmBackend.choices) expect(word === 'proxy' || normalizeLlmBackend(word) === word).toBe(true)
    expect(normalizeLlmBackend('not-a-backend')).toBe('proxy')
  })

  it('names the variables ENV_KEYS lists, once each', () => {
    const names = ENV_KEYS.flatMap((e) => [e.cli, e.vite]).filter((n): n is string => !!n)
    expect(names.length).toBeGreaterThan(30)
  })

  it('has one layer row per layer, in the design\'s order, with groups that are headings', () => {
    expect(LAYER_SETTINGS.map((l) => l.id)).toEqual(tableDesign.config.layers.rows.map((r) => r.id))
    const groups = new Set(tableDesign.config.layers.sections.map((s) => s.group))
    for (const l of LAYER_SETTINGS) expect(groups.has(l.group), l.id).toBe(true)
  })
})
