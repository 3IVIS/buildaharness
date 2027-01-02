import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { createMemorySettingsStore } from '@buildaharness/runtime'
import { openIdbFsBackend } from '@buildaharness/runtime/browser'
import { createRunController } from '../app-screen/run-controller'
import { toy } from './run-fixture'

const file = (name: string, text: string) => ({ name, size: text.length, text: async () => text })

async function ready() {
  const seen = { keys: [] as (string | undefined)[] }
  const fs = await openIdbFsBackend({ factory: null })
  const c = createRunController(toy(seen), { fs, settings: createMemorySettingsStore() })
  await c.init()
  return { c, fs, seen }
}

describe('the run controller', () => {
  it('comes up ready, with the files kept or not said plainly', async () => {
    const { c } = await ready()
    expect(c.state()).toMatchObject({ phase: 'ready', documents: [], keyPresent: false, persistent: false })
    expect(c.state().spend).toEqual({ spentUsd: 0.25, capUsd: 1 })
  })

  it('keeps a document added while the app is still starting, instead of dropping it', async () => {
    const fs = await openIdbFsBackend({ factory: null })
    const c = createRunController(toy({ keys: [] }), { fs, settings: createMemorySettingsStore() })
    void c.init() // not awaited: the person is quick
    await c.addFiles([file('early.txt', 'E')])
    expect(c.state().documents).toEqual([{ path: 'early.txt', size: 1 }])
  })

  it('takes uploaded documents under the app limits and says what it left out', async () => {
    const { c } = await ready()
    await c.addFiles([file('a.txt', 'A'), file('b.pdf', 'x'), file('c.txt', 'x'.repeat(500))])
    expect(c.state().documents).toEqual([{ path: 'a.txt', size: 1 }])
    expect(c.state().skipped.map((x) => x.name)).toEqual(['b.pdf', 'c.txt'])
  })

  it('runs an action, follows it as a trace, and shows the result', async () => {
    const { c } = await ready()
    await c.addFiles([file('a.txt', 'A'), file('b.txt', 'B')])
    const outcome = await c.start('count')
    expect(outcome.status).toBe('done')
    expect(c.state().trace.map((t) => t.kind)).toEqual(['start', 'progress', 'done'])
    expect(c.state().trace[1]!.text).toBe('Counting: 2 of 2')
    expect(c.state().result).toEqual(['count: {"count":2}'])
    expect(c.state().phase).toBe('ready')
  })

  it('waits for the person: an approval changes the tab\'s copy, a decline changes nothing', async () => {
    const { c, fs } = await ready()
    await c.addFiles([file('a.txt', 'A'), file('b.txt', 'B')])
    await c.start('remove', { name: 'a.txt' })
    const [decision] = c.state().decisions
    expect(decision!.summary).toBe('Remove a.txt')
    expect(await fs.readTextFile('/docs/a.txt')).toBe('A')
    await c.decide(decision!.id, 'decline')
    expect(c.state().decisions).toEqual([])
    expect(await fs.readTextFile('/docs/a.txt')).toBe('A')

    await c.start('remove', { name: 'b.txt' })
    await c.decide(c.state().decisions[0]!.id, 'approve')
    expect(await fs.readTextFile('/docs/b.txt')).toBeUndefined()
    expect(c.state().documents.map((d) => d.path)).toEqual(['a.txt'])
  })

  it('holds the key for the session only: it reaches the app, and is nowhere in the state or the trace', async () => {
    const { c, seen } = await ready()
    await c.setKey('sk-secret-123')
    expect(seen.keys.at(-1)).toBe('sk-secret-123')
    expect(c.state().keyPresent).toBe(true)
    await c.start('count')
    expect(JSON.stringify(c.state())).not.toContain('sk-secret-123')
    await c.clearKey()
    expect(seen.keys.at(-1)).toBeUndefined()
    expect(c.state().keyPresent).toBe(false)
  })

  it('changes the backend and the cap, and nothing else', async () => {
    const { c } = await ready()
    await c.setValue('capUsd', 0.5)
    expect(c.state().spend.capUsd).toBe(0.5)
    await expect(c.setValue('folder', '/etc')).rejects.toThrow(/not a setting/)
  })

  it('hands back the documents for a download, and can clear them', async () => {
    const { c } = await ready()
    await c.addFiles([file('a.txt', 'A')])
    expect(await c.exportDocuments()).toEqual([{ path: 'a.txt', text: 'A' }])
    await c.removeAllDocuments()
    expect(c.state().documents).toEqual([])
  })

  it('reports a template that will not load, in the state', async () => {
    const c = createRunController({ ...toy({ keys: [] }), load: async () => { throw new Error('no bundle') } }, { fs: await openIdbFsBackend({ factory: null }) })
    await c.init()
    expect(c.state().error).toBe('no bundle')
  })
})

const asText = (v: string | Uint8Array | undefined): string => (typeof v === 'string' ? v : new TextDecoder().decode(v))

describe('exporting the project', () => {
  it('packs the design and cases with the provider and the cap, and no key and no documents', async () => {
    const { toyDesign } = await import('./run-fixture')
    const { unpackProject } = await import('@buildaharness/project')
    const seen = { keys: [] as (string | undefined)[] }
    const c = createRunController({ ...toy(seen), project: { design: toyDesign(), cases: [] } }, { fs: await openIdbFsBackend({ factory: null }), settings: createMemorySettingsStore() })
    await c.init()
    await c.setKey('sk-secret-123')
    await c.addFiles([file('a.txt', 'A')])
    await c.setValue('capUsd', 0.5)
    const r = c.exportProject()
    expect(r.ok, JSON.stringify(r)).toBe(true)
    if (!r.ok) return
    expect(r.fileName).toBe('toy.bah')
    const unpacked = unpackProject(r.bytes)
    expect(unpacked.ok).toBe(true)
    if (!unpacked.ok) return
    expect(Object.keys(unpacked.files).sort()).toContain('project.json')
    expect(JSON.parse(asText(unpacked.files['settings.json']))).toMatchObject({ limits: { spendCapUsd: 0.5 }, model: { backend: 'anthropic' } })
    expect(Object.values(unpacked.files).map(asText).join('\n')).not.toContain('sk-secret-123')
    expect(Object.keys(unpacked.files).some((p) => p.includes('a.txt'))).toBe(false)
  })

  it('says so when the template has no project', async () => {
    const { c } = await ready()
    expect(c.exportProject()).toEqual({ ok: false, message: 'This template has no project to export.' })
  })
})
