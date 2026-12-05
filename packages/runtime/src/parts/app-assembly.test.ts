import { describe, it, expect } from 'vitest'
import { appNames, defineAssembly, loadPrompts, omitUndefined, PromptMissingError } from './app-assembly'

interface Cfg { model?: string; limit?: number; project?: string }
interface Opts { model?: string; client: string; spend?: { limit: number }; project?: string; extra?: boolean }
interface Plat { client: string; root?: string; features: { spend: boolean; project: boolean; extra: boolean } }

const build = defineAssembly<Cfg, Plat, Opts, 'spend' | 'project' | 'extra'>({
  base: (c, p) => ({ client: p.client, model: c.model ?? 'default' }),
  gates: [
    { feature: 'project', apply: (c, p) => ({ project: c.project || p.root }) },
    { feature: 'spend', apply: (c) => (c.limit !== undefined ? { spend: { limit: c.limit } } : undefined) },
    { feature: 'extra', apply: () => ({ extra: true }) },
  ],
})

describe('defineAssembly', () => {
  const none = { spend: false, project: false, extra: false }
  it('passes only the base when no feature is on', () => {
    expect(build({ limit: 1, project: 'p' }, { client: 'c', features: none })).toEqual({ client: 'c', model: 'default' })
  })
  it('adds gated options, falling back to the platform value, and omits undefined', () => {
    const o = build({}, { client: 'c', root: '/r', features: { spend: true, project: true, extra: true } })
    expect(o).toEqual({ client: 'c', model: 'default', project: '/r', extra: true })
    expect('spend' in o).toBe(false)
    expect(build({ limit: 0 }, { client: 'c', features: { ...none, spend: true } }).spend).toEqual({ limit: 0 })
  })
  it('omitUndefined keeps false, 0 and null', () => {
    expect(omitUndefined({ a: undefined, b: false, c: 0, d: null })).toEqual({ b: false, c: 0, d: null })
  })
})

describe('appNames', () => {
  it('derives names and keeps the legacy ones', () => {
    const n = appNames({ id: 'aielia', name: 'Aielia', version: '1', envPrefix: 'ASSISTANT', legacy: { dataDirName: 'old', storageNamespace: 'old' } })
    expect(n.envName('MODEL')).toBe('ASSISTANT_MODEL')
    expect(n.storageKeys('cfg')).toEqual(['aielia:cfg', 'old:cfg'])
    expect(n.legacyDataDirName).toBe('old')
    expect(appNames({ id: 'x', name: 'X', version: '1', envPrefix: 'X' }).storageKeys('k')).toEqual(['x:k'])
  })
})

describe('loadPrompts', () => {
  it('reads each file and names the missing one', async () => {
    const files: Record<string, string> = { 'a.md': 'A' }
    const read = async (f: string) => files[f]
    expect(await loadPrompts({ system: 'a.md' }, read)).toEqual({ system: 'A' })
    await expect(loadPrompts({ system: 'a.md', other: 'b.md' }, read)).rejects.toBeInstanceOf(PromptMissingError)
  })
})
