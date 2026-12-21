// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appManifest } from '../src/index.js'
import { catalogue, examples } from './support.js'

describe('appManifest', () => {
  it.each(examples().map((e) => [e.name, e] as const))('%s: names its actions, settings, folders and where it runs', (_name, example) => {
    const m = appManifest(example.design, catalogue)
    expect(m.id).toBe(example.design.identity.id)
    expect(m.actions.map((a) => a.name)).toEqual(Object.keys(example.design.actions))
    expect(m.settings.map((s) => s.key)).toEqual(Object.keys(example.design.settings))
    for (const f of m.folders) expect(m.settings.find((s) => s.key === f.setting)?.role).toBe('folder')
    if (m.model) expect(m.settings.find((s) => s.key === m.model!.keySetting)).toMatchObject({ role: 'model_key', secret: true })
    expect(m.settings.filter((s) => s.secret).every((s) => s.default === undefined)).toBe(true)
    expect(m.environments.local.status).toBe('runs')
    expect(m.whereItRuns.length).toBeGreaterThan(0)
  })

  it('the document design: one folder of text documents, a model with a cap, a move that waits for approval, runs in a browser, exports apart', () => {
    const design = JSON.parse(readFileSync(new URL('../../doc-triage-reference/design/doc-triage.app.json', import.meta.url), 'utf8'))
    const m = appManifest(design, catalogue)
    expect(m.folders).toEqual([{ name: 'docs', setting: 'folder', extensions: ['.txt', '.md', '.markdown'], maxFileBytes: 100000, maxFiles: 500 }])
    expect(m.model).toEqual({ backends: ['anthropic', 'openai', 'openrouter', 'deepseek'], backendSetting: 'backend', keySetting: 'apiKey', capSetting: 'capUsd' })
    expect(m.actions.find((a) => a.name === 'move')?.decision).toBe('move')
    expect(m.settings.find((s) => s.key === 'capUsd')?.role).toBe('spend_cap')
    expect(m.environments.browser.status).toBe('runs')
    expect(m.exportNeeds).toEqual(['node_service'])
    expect(m.capabilities).not.toContain('node_service')
  })

  it('a design with nothing in it still gives a manifest, never an exception', () => {
    const m = appManifest({}, catalogue)
    expect(m).toMatchObject({ id: '', actions: [], settings: [], folders: [] })
    expect(m.environments.browser.status).toBe('runs')
  })
})
