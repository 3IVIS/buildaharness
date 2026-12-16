// @vitest-environment node
// The capability model (plan 5.3): the data file is complete and consistent, every shared part has a computed capability set, every
// reviewed override names a part and changes something, and the real example designs need what we say they need.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  capabilityData,
  DECISION_NEEDS as CAPABILITY_DECISION_NEEDS,
  USES as CAPABILITY_USES,
  environmentsFor,
  partCapabilities,
  requiredCapabilities,
  whereItRuns,
  type CapabilityId,
} from '../src/capabilities'
import { parts } from '../src/parts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const design = (path: string): object => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8')) as object
const EXAMPLES = 'packages/app-generator/examples'

const vocabulary = capabilityData.capabilities.map((c) => c.id)
const partById = new Map(parts.map((p) => [p.id, p]))
/** A part whose reviewed override may take away what the metadata rules gave (the override's reason says why). */
const overridden = new Set(capabilityData.overrides.map((o) => o.part))

describe('capability data', () => {
  it('has a unique, described vocabulary', () => {
    expect(new Set(vocabulary).size).toBe(vocabulary.length)
    for (const c of capabilityData.capabilities) {
      expect(c.name.length).toBeGreaterThan(0)
      expect(c.because.length).toBeGreaterThan(5)
      expect(c.description.length).toBeGreaterThan(0)
    }
  })

  it('has three environments with a reasoned cell for every capability', () => {
    expect(capabilityData.environments.map((e) => e.id)).toEqual(['browser', 'local', 'remote'])
    for (const env of capabilityData.environments) {
      expect(Object.keys(env.provides).sort()).toEqual([...vocabulary].sort())
      for (const [id, cell] of Object.entries(env.provides)) {
        expect(['yes', 'limited', 'no'], `${env.id}.${id}`).toContain(cell.level)
        expect(cell.reason.length, `${env.id}.${id}`).toBeGreaterThan(10)
      }
      expect(env.evidence.length).toBeGreaterThan(0)
    }
  })

  it('only names capabilities of the vocabulary in its rules', () => {
    const ids = new Set<string>(vocabulary)
    const d = capabilityData.derivation
    for (const r of [...d.portTypes, d.writeLevels, d.networkDefault, ...d.imports]) for (const c of r.adds) expect(ids.has(c), c).toBe(true)
    for (const o of capabilityData.overrides) for (const c of [...(o.add ?? []), ...(o.remove ?? [])]) expect(ids.has(c), `${o.part}: ${c}`).toBe(true)
    for (const list of [...Object.values(CAPABILITY_DECISION_NEEDS)]) for (const c of list) expect(ids.has(c), c).toBe(true)
  })

  it('names port types and imports that exist in the catalogue', () => {
    const types = new Set(parts.flatMap((p) => p.ports.map((x) => x.type)))
    for (const r of capabilityData.derivation.portTypes) expect(types.has(r.type), r.type).toBe(true)
    const imports = new Set(parts.map((p) => p.implementation.import))
    for (const r of capabilityData.derivation.imports) expect(imports.has(r.import), r.import).toBe(true)
  })
})

describe('part capabilities', () => {
  it('computes a capability set for every shared part', () => {
    expect(parts.length).toBeGreaterThan(250)
    for (const p of parts) {
      const set = partCapabilities(p)
      expect(Array.isArray(set), p.id).toBe(true)
      expect(new Set(set).size, p.id).toBe(set.length)
    }
  })

  it('gives every part that declares outbound network use at least one capability', () => {
    for (const p of parts.filter((x) => x.effects.network.length > 0)) expect(partCapabilities(p).length > 0 || overridden.has(p.id), p.id).toBe(true)
  })

  it('gives every part that takes a file backend a file capability', () => {
    for (const p of parts.filter((x) => x.ports.some((y) => y.type === 'FsBackend') && !overridden.has(x.id))) expect(partCapabilities(p), p.id).toContain('filesystem_read')
  })

  it('has overrides that name an existing part, once, with a reason', () => {
    const seen = new Set<string>()
    for (const o of capabilityData.overrides) {
      expect(partById.has(o.part), `${o.part} is not a part`).toBe(true)
      expect(seen.has(o.part), `${o.part} twice`).toBe(false)
      seen.add(o.part)
      expect(o.reason.length, o.part).toBeGreaterThan(15)
      expect((o.add ?? []).length + (o.remove ?? []).length, `${o.part} changes nothing`).toBeGreaterThan(0)
      for (const c of o.add ?? []) expect(o.remove ?? [], `${o.part} adds and removes ${c}`).not.toContain(c)
    }
  })

  it('has overrides that each change the result of the metadata rules', () => {
    for (const o of capabilityData.overrides) {
      const metadata = metadataCapabilities(o.part)
      const effective = (o.add ?? []).some((c) => !metadata.has(c)) || (o.remove ?? []).some((c) => metadata.has(c))
      expect(effective, `${o.part}: the override changes nothing`).toBe(true)
    }
  })

  it('names catalogue parts in the design-section table', () => {
    for (const [section, ids] of Object.entries(CAPABILITY_USES)) for (const id of ids) expect(partById.has(id), `${section}: ${id}`).toBe(true)
  })
})

/** What the metadata rules alone give for a part, computed here from the data so an override cannot hide a no-op. */
function metadataCapabilities(id: string): Set<CapabilityId> {
  const part = partById.get(id)!
  const d = capabilityData.derivation
  const out = new Set<CapabilityId>()
  const types = new Set(part.ports.map((p) => p.type))
  for (const r of d.portTypes) if (types.has(r.type)) r.adds.forEach((c) => out.add(c))
  if (types.has(d.writeLevels.ifPortType) && d.writeLevels.levels.includes(part.effects.level)) d.writeLevels.adds.forEach((c) => out.add(c))
  if (part.effects.network.length > 0) d.networkDefault.adds.forEach((c) => out.add(c))
  for (const r of d.imports) if (part.implementation.import === r.import) r.adds.forEach((c) => out.add(c))
  return out
}

describe('environmentsFor', () => {
  it('runs a project that needs nothing everywhere', () => {
    const v = environmentsFor([])
    expect(v.browser.status).toBe('runs')
    expect(v.local.status).toBe('runs')
    expect(v.remote.status).toBe('runs')
    expect(whereItRuns(v)).toBe('Runs in your browser')
  })

  it('names what the browser lacks, in plain words', () => {
    const v = environmentsFor(['shell', 'node_service'])
    expect(v.browser.status).toBe('needs')
    if (v.browser.status !== 'needs') return
    expect(v.browser.missing.map((m) => m.capability)).toEqual(['shell', 'node_service'])
    expect(v.browser.missing[0].message).toContain('it runs commands on your computer')
    expect(v.local.status).toBe('runs')
    expect(whereItRuns(v)).toBe('Needs the desktop or command-line runtime and the node service because it runs commands on your computer and it runs code steps in the node service')
  })

  it('counts a limited cell as running, with the limit as a note', () => {
    const v = environmentsFor(['filesystem_read', 'model_call'])
    expect(v.browser.status).toBe('runs')
    if (v.browser.status !== 'runs') return
    expect(v.browser.notes.join(' ')).toContain('upload')
    expect(v.browser.notes.join(' ')).toContain('proxy')
  })

  it('says the desktop needs more than it has when nothing provides a capability', () => {
    const v = environmentsFor(['notifications'])
    expect(v.local.status).toBe('needs')
    expect(whereItRuns(v)).toContain('more than')
  })

  it('marks the remote environment as planned', () => {
    expect(environmentsFor([]).remote.planned).toBe(true)
    expect(environmentsFor([]).browser.planned).toBe(false)
  })

  it('reads mail as a local-only need and shell as local-only', () => {
    const v = environmentsFor(['mail_transport', 'shell'])
    expect(v.browser.status).toBe('needs')
    expect(v.local.status).toBe('runs')
    expect(v.remote.status).toBe('needs')
  })
})

describe('the real example designs', () => {
  const report = (path: string) => requiredCapabilities(design(path), parts)
  const sorted = (c: CapabilityId[]) => [...c].sort()

  // Each expectation is written from reading the design, before the computation.
  const CASES: { name: string; path: string; needs: CapabilityId[]; browser: 'runs' | 'needs'; local: 'runs' }[] = [
    // A folder of notes (read), a model judges them, a secret key; records persist (storage, not files). Its export asks for registered
    // code nodes, which call the node service.
    { name: 'note-check', path: `${EXAMPLES}/notes/design/note-check.app.json`, needs: ['filesystem_read', 'model_call', 'secret_store'], browser: 'runs', local: 'runs' },
    // An editor over stored texts. The chat is bound to a folder setting (read); the texts are records, so nothing writes files.
    { name: 'note-editor', path: `${EXAMPLES}/note-editor/design/note-editor.app.json`, needs: ['filesystem_read', 'model_call', 'secret_store'], browser: 'runs', local: 'runs' },
    { name: 'meeting-minutes', path: `${EXAMPLES}/meeting-minutes/design/meeting-minutes.app.json`, needs: ['filesystem_read', 'model_call', 'secret_store'], browser: 'runs', local: 'runs' },
    // Closing a ticket moves its file into closed/ (a rename decision): it writes files.
    { name: 'ticket-desk', path: `${EXAMPLES}/ticket-desk/design/ticket-desk.app.json`, needs: ['filesystem_read', 'filesystem_write', 'model_call', 'secret_store'], browser: 'runs', local: 'runs' },
    // Tools list and read book notes from a folder; plans, goals and memory are records.
    { name: 'reading-list', path: `${EXAMPLES}/reading-list/design/reading-list.app.json`, needs: ['filesystem_read', 'model_call', 'secret_store'], browser: 'runs', local: 'runs' },
    // Judges documents and moves them into folders (file_move), and exports four frameworks.
    { name: 'doc-triage', path: 'packages/doc-triage-reference/design/doc-triage.app.json', needs: ['filesystem_read', 'filesystem_write', 'model_call', 'secret_store'], browser: 'runs', local: 'runs' },
  ]

  for (const c of CASES) {
    it(`${c.name} needs ${c.needs.join(', ')}`, () => {
      const r = report(c.path)
      expect(sorted(r.capabilities)).toEqual(c.needs)
      expect(r.details.every((d) => d.because.length > 0)).toBe(true)
      const v = environmentsFor(r.capabilities)
      expect(v.browser.status).toBe(c.browser)
      expect(v.local.status).toBe(c.local)
    })
  }

  it('the folder apps run in the browser on the tab\'s copy of the files, and say so', () => {
    const r = report(`${EXAMPLES}/ticket-desk/design/ticket-desk.app.json`)
    const v = environmentsFor(r.capabilities)
    expect(whereItRuns(v)).toBe('Runs in your browser')
    if (v.browser.status !== 'runs') throw new Error('expected the browser to run it')
    expect(v.browser.notes.join(' ')).toContain('copy of the files kept in the tab')
  })

  it('exports are a separate step: they never decide where the app runs, and are reported on their own', () => {
    const r = report('packages/doc-triage-reference/design/doc-triage.app.json')
    expect(r.capabilities).not.toContain('node_service')
    expect(r.exportNeeds.map((n) => n.capability)).toEqual(['node_service'])
    expect(report(`${EXAMPLES}/note-editor/design/note-editor.app.json`).exportNeeds).toEqual([])
  })

  it('says in the sentence when hand-written code was not checked', () => {
    const r = report(`${EXAMPLES}/note-editor/design/note-editor.app.json`)
    expect(whereItRuns(environmentsFor(r.capabilities), r)).toBe('Runs in your browser (the design has hand-written code that was not checked)')
  })

  it('stays browser-safe: the module imports no node: built-in', () => {
    const source = readFileSync(resolve(ROOT, 'packages/nodes/src/capabilities.ts'), 'utf8')
    expect(source).not.toMatch(/from 'node:/)
  })

  it('reports the hand-written code it cannot see', () => {
    expect(report(`${EXAMPLES}/note-editor/design/note-editor.app.json`).unchecked.length).toBeGreaterThan(0)
    expect(report(`${EXAMPLES}/reading-list/design/reading-list.app.json`).unchecked.length).toBeGreaterThan(0)
    expect(report(`${EXAMPLES}/notes/design/note-check.app.json`).unchecked).toEqual([])
  })

  it('lists the parts each design uses, all in the catalogue', () => {
    for (const c of CASES) for (const id of report(c.path).parts) expect(partById.has(id), `${c.name}: ${id}`).toBe(true)
    expect(report('packages/doc-triage-reference/design/doc-triage.app.json').parts).toEqual(expect.arrayContaining(['parts.documents', 'parts.judge_batch', 'parts.file_move']))
  })

  it('reads a mailbox design as a mail need that the browser lacks', () => {
    const r = requiredCapabilities(
      { model: { backends: ['openai'] }, settings: { key: { type: 'string', secret: true } }, ports: { inbox: { kind: 'mailbox', route: 'imap' } }, actions: {} },
      parts,
    )
    expect(r.capabilities).toEqual(expect.arrayContaining(['mail_transport', 'background', 'model_call', 'secret_store']))
    expect(environmentsFor(r.capabilities).browser.status).toBe('needs')
  })

  it('reads a command approval as a shell need and a claude-only backend as shell and local network', () => {
    const r = requiredCapabilities({ model: { backends: ['claude-cli'] }, decisions: { run: { part: 'parts.approval_kinds', operation: 'shell' } }, actions: {} }, parts)
    expect(r.capabilities).toEqual(expect.arrayContaining(['shell', 'local_network']))
    expect(r.capabilities).not.toContain('web_access')
  })
})
