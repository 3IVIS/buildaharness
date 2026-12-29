import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { createMemorySettingsStore } from '@buildaharness/runtime'
import { openIdbFsBackend } from '@buildaharness/runtime/browser'
import { createRunController } from './run-controller'
import { openProject } from './project-open'
import { toy, toyDesign } from './run-fixture'

const asDoc = () => {
  const t = toy({ keys: [] })
  return { ...t, manifest: { ...t.manifest, id: 'doc-triage', version: String((toyDesign() as { identity: { version: string } }).identity.version) }, project: { design: toyDesign(), cases: [] } }
}

describe('opening a project', () => {
  it('a project made from a built-in template opens as that template, with its provider and cap', async () => {
    const template = asDoc()
    const c = createRunController(template, { fs: await openIdbFsBackend({ factory: null }), settings: createMemorySettingsStore() })
    await c.init()
    await c.setValue('capUsd', 0.25)
    const exported = c.exportProject()
    if (!exported.ok) throw new Error(exported.message)

    const opened = openProject(exported.bytes, [template])
    expect(opened.kind).toBe('template')
    if (opened.kind !== 'template') return
    expect(opened.template.id).toBe('toy')
    expect(opened.settings.limits?.spendCapUsd).toBe(0.25)

    const fresh = createRunController(template, { fs: await openIdbFsBackend({ factory: null }), settings: createMemorySettingsStore() })
    await fresh.init()
    await fresh.applyProjectSettings(opened.settings)
    expect(fresh.state().spend.capUsd).toBe(0.25)
  })

  it('an edited copy that kept the id and version is not replaced by the built-in app', async () => {
    const template = asDoc()
    const edited = structuredClone(toyDesign()) as { identity: { description?: string } }
    edited.identity.description = 'changed by hand'
    const c = createRunController({ ...template, project: { design: edited as never, cases: [] } }, { fs: await openIdbFsBackend({ factory: null }), settings: createMemorySettingsStore() })
    await c.init()
    const exported = c.exportProject()
    if (!exported.ok) throw new Error(exported.message)
    expect(openProject(exported.bytes, [template]).kind).toBe('other')
  })

  it('a design that is not built in is described, with where it can run, and handed on', async () => {
    const template = asDoc()
    const c = createRunController(template, { fs: await openIdbFsBackend({ factory: null }), settings: createMemorySettingsStore() })
    await c.init()
    const exported = c.exportProject()
    if (!exported.ok) throw new Error(exported.message)
    const opened = openProject(exported.bytes, [])
    expect(opened.kind).toBe('other')
    if (opened.kind !== 'other') return
    expect(opened.message).toContain('not one of the templates built into this Studio')
    expect(opened.manifest.actions.length).toBeGreaterThan(0)
    // what the design view needs to open it
    expect((opened.design as { identity: { id: string } }).identity.id).toBe(template.manifest.id)
    expect(Array.isArray(opened.cases)).toBe(true)
  })

  it('a file that is not a project is refused in words, never an exception', () => {
    expect(openProject(new TextEncoder().encode('hello'), []).kind).toBe('invalid')
    expect(openProject(new Uint8Array(), []).kind).toBe('invalid')
  })
})
