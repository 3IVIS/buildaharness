import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import {
  describeParts, designFileName, exportChecks, fieldChoices, partApproval, starterDraft, designReducer, explainRefusal, initialState, isLinearFlow, issuesUnder, parseDesignFile,
  serialiseDesign, stepConfigKeys, validateDraft,
} from './design-state'
import type { DesignAction, Draft } from './design-state'

const catalogue = partsFile as unknown as PartCatalogue
const part = (id: string) => catalogue.parts.find((p) => p.id === id)!
const run = (actions: DesignAction[], from = initialState()) => actions.reduce(designReducer, from)

describe('catalogue', () => {
  it('lists every part with description and support per framework', () => {
    const list = describeParts(catalogue)
    expect(list).toHaveLength(catalogue.parts.length)
    const docs = list.find((p) => p.id === 'parts.documents')!
    expect(docs.description).not.toBe('')
    expect(docs.support.map((s) => s.framework)).toEqual(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'])
    expect(docs.stepOperations).toEqual(['listDocuments'])
    expect(list.find((p) => p.id === 'parts.file_move')!.isDecision).toBe(true)
  })
  it('knows which settings a step needs', () => {
    expect(stepConfigKeys(part('parts.judge_batch'), 'judgeBatch')).toEqual({ judgement: 'judgement' })
  })
})

describe('reducer', () => {
  it('builds actions, adds steps in order and keeps the flow one chain', () => {
    const s = run([
      { type: 'addAction', name: 'list' },
      { type: 'addStep', action: 'list', part: part('parts.documents'), operation: 'listDocuments' },
      { type: 'addStep', action: 'list', part: part('parts.judge_batch'), operation: 'judgeBatch' },
    ])
    const flow = (s.draft.actions as any).list.flow
    expect(flow.nodes.map((n: any) => n.id)).toEqual(['start', 'documents', 'judge_batch', 'done'])
    expect(isLinearFlow((s.draft.actions as any).list)).toBe(true)
    expect(s.selectedAction).toBe('list')
    expect(s.dirty).toBe(true)
    const moved = run([{ type: 'moveStep', action: 'list', nodeId: 'judge_batch', by: -1 }], s)
    expect((moved.draft.actions as any).list.flow.nodes.map((n: any) => n.id)).toEqual(['start', 'judge_batch', 'documents', 'done'])
    const removed = run([{ type: 'removeStep', action: 'list', nodeId: 'documents' }], moved)
    expect(isLinearFlow((removed.draft.actions as any).list)).toBe(true)
  })
  it('does not mutate the previous state', () => {
    const a = initialState()
    const before = JSON.stringify(a.draft)
    designReducer(a, { type: 'addSetting', name: 'folder' })
    expect(JSON.stringify(a.draft)).toBe(before)
  })
  it('refuses bad and duplicate names with the same state', () => {
    const s = run([{ type: 'addSetting', name: 'folder' }])
    expect(designReducer(s, { type: 'addSetting', name: 'folder' })).toBe(s)
    expect(explainRefusal(s, { type: 'addAction', name: 'Bad Name' })).toMatch(/hyphens/)
  })
  it('refuses to edit a flow with branches', () => {
    const draft = JSON.parse(readFileSync(resolve(__dirname, '../../packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')) as Draft
    const s = initialState(draft)
    const refused: DesignAction = { type: 'addStep', action: 'review', part: part('parts.documents'), operation: 'listDocuments' }
    // review is linear in the reference; make it branch
    ;(draft.actions as any).review.flow.nodes.splice(1, 0, { id: 'c', type: 'condition' })
    expect(explainRefusal(s, refused)).toMatch(/branches/)
    expect(designReducer(s, refused)).toBe(s)
  })
  it('sets and removes values by path', () => {
    const s = run([{ type: 'set', path: ['identity', 'name'], value: 'X' }])
    expect((s.draft.identity as any).name).toBe('X')
    expect((run([{ type: 'remove', path: ['identity', 'name'] }], s).draft.identity as any).name).toBeUndefined()
  })
})

describe('validation and files', () => {
  it('reports problems live and clears them when fixed', () => {
    const s = run([
      { type: 'addAction', name: 'list' },
      { type: 'addStep', action: 'list', part: part('parts.documents'), operation: 'listDocuments' },
    ])
    const bad = validateDraft(s.draft, catalogue)
    expect(bad.ok).toBe(false)
    expect(issuesUnder(bad.issues, 'actions.list').length).toBeGreaterThan(0)
  })
  it('accepts the reference design unchanged', () => {
    const text = readFileSync(resolve(__dirname, '../../packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')
    const parsed = parseDesignFile(text)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(validateDraft(parsed.draft, catalogue).issues).toEqual([])
      expect(JSON.parse(serialiseDesign(parsed.draft))).toEqual(parsed.draft)
    }
  })
  it('reads and names files', () => {
    expect(parseDesignFile('{').ok).toBe(false)
    expect(parseDesignFile('[]').ok).toBe(false)
    expect(designFileName(initialState().draft)).toBe('my-app.app.json')
    expect(serialiseDesign({ a: 1 })).toBe('{\n  "a": 1\n}\n')
  })
})

describe('sections added in step E', () => {
  it('starts a new design that is valid', () => {
    const s = designReducer(initialState(), { type: 'new' })
    expect(Object.keys(s.draft.actions as object)).toEqual(['hello'])
    expect(s.selectedAction).toBe('hello')
    expect(validateDraft(starterDraft(), catalogue).ok).toBe(true)
    expect(validateDraft(starterDraft(), catalogue, ['langgraph', 'crewai']).ok).toBe(true)
  })
  it('adds a model with the settings it names', () => {
    const s = run([{ type: 'addModel' }])
    expect((s.draft.model as any).cap_setting).toBe('capUsd')
    expect(Object.keys(s.draft.settings as object)).toEqual(['backend', 'apiKey', 'capUsd'])
    expect(validateDraft(s.draft, catalogue).ok).toBe(true)
    expect(designReducer(s, { type: 'addModel' })).toBe(s)
  })
  it('adds records, extractors, app steps and decisions with checks on names', () => {
    const s = run([
      { type: 'addSetting', name: 'folder' }, { type: 'addPort', name: 'docs' }, { type: 'addRecords', name: 'judged' },
      { type: 'addExtractor', name: 'word' }, { type: 'addAppStep', name: 'tidy' },
      { type: 'addDecision', name: 'move', operation: 'move' }, { type: 'addDecision', name: 'undo', operation: 'undo' },
    ])
    expect((s.draft.records as any).judged).toEqual({ persist: true })
    expect((s.draft.ports as any).word.kind).toBe('extractor')
    expect((s.draft.app_steps as any).tidy.input.type).toBe('object')
    expect((s.draft.decisions as any).move.port).toBe('docs')
    expect((s.draft.decisions as any).move.plan.records).toBe('judged')
    expect((s.draft.decisions as any).undo.of).toBe('move')
    for (const a of [
      { type: 'addRecords', name: 'judged' }, { type: 'addExtractor', name: 'word' }, { type: 'addAppStep', name: 'tidy' },
      { type: 'addDecision', name: 'move', operation: 'move' }, { type: 'addRecords', name: 'Bad' },
    ] as DesignAction[]) expect(designReducer(s, a)).toBe(s)
  })
  it('adds properties to a schema and appends to arrays', () => {
    const s = run([
      { type: 'addAppStep', name: 'tidy' },
      { type: 'addProperty', path: ['app_steps', 'tidy', 'input', 'properties'], name: 'path' },
      { type: 'append', path: ['identity', 'tags'], value: 'x' },
      { type: 'set', path: ['identity', 'tags'], value: [{ a: 1 }] },
      { type: 'append', path: ['identity', 'tags'], value: { a: 2 } },
    ])
    expect((s.draft.app_steps as any).tidy.input.properties.path).toEqual({ type: 'string' })
    expect((s.draft.identity as any).tags).toEqual([{ a: 1 }, { a: 2 }])
    expect(designReducer(s, { type: 'addProperty', path: ['nowhere'], name: 'x' })).toBe(s)
    expect(designReducer(s, { type: 'addProperty', path: ['app_steps'], name: 'Bad' })).toBe(s)
    expect(designReducer(s, { type: 'append', path: ['identity', 'name'], value: 1 })).toBe(s)
  })
  it('toggles exports in catalogue order', () => {
    const s = run([{ type: 'toggleExport', framework: 'mastra' }, { type: 'toggleExport', framework: 'langgraph' }])
    expect(s.draft.exports).toEqual(['langgraph', 'mastra'])
    expect(run([{ type: 'toggleExport', framework: 'mastra' }], s).draft.exports).toEqual(['langgraph'])
  })
  it('offers choices drawn from the design', () => {
    const s = run([{ type: 'addSetting', name: 'folder' }, { type: 'addPort', name: 'docs' }, { type: 'addRecords', name: 'judged' }, { type: 'addDecision', name: 'move', operation: 'move' }])
    expect(fieldChoices(s.draft, catalogue, ['ports', 'docs', 'root_setting'])).toEqual(['folder'])
    expect(fieldChoices(s.draft, catalogue, ['decisions', 'move', 'port'])).toEqual(['docs'])
    expect(fieldChoices(s.draft, catalogue, ['decisions', 'move', 'part'])).toContain('parts.file_move@1')
    expect(fieldChoices(s.draft, catalogue, ['app_steps', 'a', 'input', 'properties', 'p', 'type'])).toContain('integer')
    expect(fieldChoices(s.draft, catalogue, ['identity', 'name'])).toBeUndefined()
    expect(partApproval(catalogue, 'parts.file_move@1')).toBeDefined()
    expect(partApproval(catalogue, 'parts.nope@1')).toBeUndefined()
  })
  it('says per framework why an export is not yet possible', () => {
    const s = run([{ type: 'addAppStep', name: 'tidy' }])
    const checks = exportChecks(s.draft, catalogue)
    expect(checks.map((c) => c.framework)).toEqual(['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'])
    expect(checks.every((c) => !c.ok && c.reasons.some((r) => r.path === 'app_steps'))).toBe(true)
    expect(exportChecks(starterDraft(), catalogue).every((c) => c.ok && c.reasons.length === 0)).toBe(true)
    // a framework a used part lacks is reported only for that framework
    const lacking = {
      ...catalogue,
      parts: catalogue.parts.map((p) => (p.id === 'parts.documents' ? { ...p, support: { ...p.support!, mastra: 'missing' as const } } : p)),
    }
    // the document app uses parts.documents: with that part missing in Mastra only, only Mastra is reported
    const doc = JSON.parse(readFileSync(resolve(__dirname, '../../packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')) as Draft
    const byFramework = Object.fromEntries(exportChecks(doc, lacking).map((c) => [c.framework, c]))
    expect(byFramework.mastra!.ok).toBe(false)
    expect(byFramework.mastra!.reasons.some((r) => /missing/.test(r.message))).toBe(true)
    expect(byFramework.langgraph!.reasons.some((r) => /parts\.documents/.test(r.message))).toBe(false)
  })
})
