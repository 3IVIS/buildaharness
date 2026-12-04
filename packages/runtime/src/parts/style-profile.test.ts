import { describe, expect, it } from 'vitest'
import { createMemorySettingsStore } from './settings-store'
import { cleanBrief, cleanField, cleanTerms, createProfileStore, renderStyleGuide } from './style-profile'

describe('style profile', () => {
  it('cleans a brief and drops an empty one', () => {
    expect(cleanBrief({ audience: '  devs ', tone: '   ' }, ['audience', 'tone'] as const)).toEqual({ audience: 'devs' })
    expect(cleanBrief({ tone: ' ' }, ['audience', 'tone'] as const)).toBeUndefined()
    expect(cleanField(5)).toBeUndefined()
    expect(cleanField('x'.repeat(700))).toHaveLength(600)
  })
  it('keeps the first of repeated terms and caps the list', () => {
    expect(cleanTerms([{ use: 'A', instead: 'b' }, { use: 'a' }, { use: ' ' }, { use: 'C', instead: ' ' }])).toEqual([{ use: 'A', instead: 'b' }, { use: 'C' }])
    expect(cleanTerms(Array.from({ length: 50 }, (_, i) => ({ use: `t${i}` })))).toHaveLength(40)
  })
  it('renders the guide in the labelled order', () => {
    const labels = { brief: [{ field: 'audience', label: 'Audience' }, { field: 'tone', label: 'Tone' }] }
    expect(renderStyleGuide({ tone: 'dry', audience: 'devs' }, { name: 'P', voice: 'plain', terms: [{ use: 'x', instead: 'y' }, { use: 'z' }] }, labels)).toBe('Audience: devs\nTone: dry\nVoice (P): plain\nSay "x", not "y".\nAlways write "z" exactly so.')
    expect(renderStyleGuide(undefined, undefined, labels)).toBe('')
  })
  it('stores profiles in one setting, skipping unreadable ones', async () => {
    const store = createMemorySettingsStore()
    const profiles = createProfileStore<{ id: string; name: string }>('k', (r) => (r && typeof (r as { id?: unknown }).id === 'string' ? (r as { id: string; name: string }) : undefined))
    await store.setSetting('k', [{ id: 'a', name: '1' }, 'junk'])
    await profiles.save(store, { id: 'b', name: '2' })
    await profiles.save(store, { id: 'a', name: '3' })
    expect(await profiles.load(store)).toEqual([{ id: 'b', name: '2' }, { id: 'a', name: '3' }])
    await profiles.remove(store, 'b')
    expect(await profiles.load(store)).toEqual([{ id: 'a', name: '3' }])
  })
})
