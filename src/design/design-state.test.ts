import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import {
  describeParts, designFileName, exportChecks, fieldChoices, partApproval, starterDraft, designReducer, explainRefusal, initialState, isLinearFlow, issuesUnder, parseDesignFile,
  serialiseDesign, stepConfigKeys, validateDraft, stepConfigOptions, stepConfigOptional, featureUsers,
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

describe('features', () => {
  const same = (s: ReturnType<typeof initialState>, a: DesignAction) => {
    expect(designReducer(s, a)).toBe(s)
    return explainRefusal(s, a)!
  }
  const feats = (s: ReturnType<typeof initialState>) => (s.draft.features as any[])
  it('adds, changes the kind of, edits and removes a feature', () => {
    let s = run([{ type: 'addFeature', id: 'plan-mode' }, { type: 'addFeature', id: 'budget', kind: 'budget' }])
    expect(feats(s)[0]).toMatchObject({ id: 'plan-mode', kind: 'switch', default: false, who: 'user' })
    expect(feats(s)[1]).toMatchObject({ kind: 'budget', min: 0, max: 10, default: 0 })
    s = run([{ type: 'setFeatureKind', id: 'plan-mode', kind: 'mode' }], s)
    expect(feats(s)[0]).toMatchObject({ kind: 'mode', choices: ['off', 'on'], default: 'off' })
    s = run([{ type: 'setFeature', id: 'plan-mode', field: 'choices', value: ['a', 'b', 'c'] }], s)
    expect(feats(s)[0].default).toBe('a')
    s = run([
      { type: 'setFeature', id: 'plan-mode', field: 'default', value: 'c' },
      { type: 'setFeature', id: 'plan-mode', field: 'who', value: 'operator' },
      { type: 'setFeature', id: 'plan-mode', field: 'caution', value: 'Careful.' },
      { type: 'setFeature', id: 'plan-mode', field: 'env', value: 'MYAPP_PLAN' },
      { type: 'setFeature', id: 'plan-mode', field: 'locked', value: true },
    ], s)
    expect(feats(s)[0]).toMatchObject({ default: 'c', who: 'operator', caution: 'Careful.', env: 'MYAPP_PLAN', locked: true })
    s = run([{ type: 'setFeature', id: 'plan-mode', field: 'caution', value: undefined }, { type: 'setFeature', id: 'plan-mode', field: 'locked', value: false }], s)
    expect(feats(s)[0]).not.toHaveProperty('caution')
    expect(feats(s)[0]).not.toHaveProperty('locked')
    s = run([{ type: 'setFeature', id: 'budget', field: 'max', value: 5 }, { type: 'setFeature', id: 'budget', field: 'default', value: 3 }], s)
    expect(feats(s)[1]).toMatchObject({ max: 5, default: 3 })
    s = run([{ type: 'removeFeature', id: 'plan-mode' }, { type: 'removeFeature', id: 'budget' }], s)
    expect(s.draft).not.toHaveProperty('features')
  })
  it('refuses with a reason and returns the same state', () => {
    const s = run([{ type: 'addFeature', id: 'a' }, { type: 'addFeature', id: 'm', kind: 'mode' }, { type: 'addFeature', id: 'b', kind: 'budget' }])
    expect(same(s, { type: 'addFeature', id: 'Bad Id' })).toMatch(/feature id/)
    expect(same(s, { type: 'addFeature', id: 'a' })).toMatch(/already/)
    expect(same(s, { type: 'removeFeature', id: 'zz' })).toMatch(/no feature/)
    expect(same(s, { type: 'setFeatureKind', id: 'zz', kind: 'mode' })).toMatch(/no feature/)
    expect(same(s, { type: 'setFeature', id: 'a', field: 'default', value: 'x' })).toMatch(/on or off/)
    expect(same(s, { type: 'setFeature', id: 'm', field: 'default', value: 'nope' })).toMatch(/choices/)
    expect(same(s, { type: 'setFeature', id: 'm', field: 'choices', value: ['one'] })).toMatch(/two choices/)
    expect(same(s, { type: 'setFeature', id: 'a', field: 'choices', value: ['x', 'y'] })).toMatch(/Only a mode/)
    expect(same(s, { type: 'setFeature', id: 'b', field: 'default', value: 99 })).toMatch(/above the maximum/)
    expect(same(s, { type: 'setFeature', id: 'b', field: 'min', value: 20 })).toMatch(/above the maximum/)
    expect(same(s, { type: 'setFeature', id: 'a', field: 'min', value: 1 })).toMatch(/Only a budget/)
    expect(same(s, { type: 'setFeature', id: 'a', field: 'who', value: 'all' })).toMatch(/user/)
    expect(same(s, { type: 'setFeature', id: 'a', field: 'env', value: 'lower' })).toMatch(/upper case/)
    expect(same(s, { type: 'setFeature', id: 'a', field: 'description', value: '' })).toMatch(/description/)
    expect(same(s, { type: 'toggleFeatureRequires', id: 'a', requires: 'a' })).toMatch(/itself/)
    expect(same(s, { type: 'toggleFeatureRequires', id: 'a', requires: 'zz' })).toMatch(/no feature/)
  })
  it('requires, and refuses to remove a feature that is still named', () => {
    let s = run([{ type: 'addFeature', id: 'a' }, { type: 'addFeature', id: 'b' }, { type: 'toggleFeatureRequires', id: 'b', requires: 'a' }])
    expect(feats(s)[1].requires).toEqual(['a'])
    expect(featureUsers(s.draft, 'a')).toEqual(['feature "b"'])
    expect(same(s, { type: 'removeFeature', id: 'a' })).toMatch(/still used by feature "b"/)
    s = run([{ type: 'toggleFeatureRequires', id: 'b', requires: 'a' }], s)
    expect(feats(s)[1]).not.toHaveProperty('requires')
    s = run([{ type: 'addTool', name: 'peek' }, { type: 'setTool', name: 'peek', field: 'enabled_by', value: 'a' }], s)
    expect(same(s, { type: 'removeFeature', id: 'a' })).toMatch(/tool "peek"/)
  })
})

describe('tools', () => {
  it('adds, edits and removes a tool, and drops the empty section', () => {
    let s = run([{ type: 'addFeature', id: 'web' }, { type: 'addDecision', name: 'approveSend', operation: 'move' }, { type: 'addTool', name: 'fetch' }])
    expect((s.draft.tools as any).fetch).toEqual({ effect: 'read', harness_class: 'read' })
    s = run([
      { type: 'setTool', name: 'fetch', field: 'effect', value: 'outward' },
      { type: 'setTool', name: 'fetch', field: 'harness_class', value: 'network' },
      { type: 'setTool', name: 'fetch', field: 'output', value: 'untrusted' },
      { type: 'setTool', name: 'fetch', field: 'enabled_by', value: 'web' },
      { type: 'setTool', name: 'fetch', field: 'stage', value: 'approveSend' },
      { type: 'setTool', name: 'fetch', field: 'description', value: 'Get a page.' },
    ], s)
    expect((s.draft.tools as any).fetch).toEqual({ effect: 'outward', harness_class: 'network', output: 'untrusted', enabled_by: 'web', stage: { decision: 'approveSend' }, description: 'Get a page.' })
    s = run([{ type: 'setTool', name: 'fetch', field: 'stage', value: undefined }, { type: 'setTool', name: 'fetch', field: 'output', value: undefined }], s)
    expect((s.draft.tools as any).fetch).not.toHaveProperty('stage')
    expect((s.draft.tools as any).fetch).not.toHaveProperty('output')
    s = run([{ type: 'removeTool', name: 'fetch' }], s)
    expect(s.draft).not.toHaveProperty('tools')
  })
  it('refuses with a reason and returns the same state', () => {
    const s = run([{ type: 'addTool', name: 'fetch' }])
    const refuse = (a: DesignAction) => { expect(designReducer(s, a)).toBe(s); return explainRefusal(s, a)! }
    expect(refuse({ type: 'addTool', name: 'Bad-Name' })).toMatch(/tool name/)
    expect(refuse({ type: 'addTool', name: 'fetch' })).toMatch(/already/)
    expect(refuse({ type: 'removeTool', name: 'zz' })).toMatch(/no tool/)
    expect(refuse({ type: 'setTool', name: 'zz', field: 'effect', value: 'read' })).toMatch(/no tool/)
    expect(refuse({ type: 'setTool', name: 'fetch', field: 'effect', value: 'wild' })).toMatch(/effect/)
    expect(refuse({ type: 'setTool', name: 'fetch', field: 'harness_class', value: 'x' })).toMatch(/class/)
    expect(refuse({ type: 'setTool', name: 'fetch', field: 'output', value: 'x' })).toMatch(/data or untrusted/)
    expect(refuse({ type: 'setTool', name: 'fetch', field: 'enabled_by', value: 'nope' })).toMatch(/no feature/)
    expect(refuse({ type: 'setTool', name: 'fetch', field: 'stage', value: 'nope' })).toMatch(/no decision/)
  })
})

describe('custom actions', () => {
  it('adds, edits, needs features and removes', () => {
    let s = run([{ type: 'addFeature', id: 'digest' }, { type: 'addCustomAction', name: 'send-digest' }])
    expect((s.draft.custom_actions as any)['send-digest'].input).toEqual({ type: 'object', properties: {} })
    s = run([
      { type: 'setCustomAction', name: 'send-digest', field: 'description', value: 'Send it.' },
      { type: 'setCustomAction', name: 'send-digest', field: 'stop', value: 'soft' },
      { type: 'toggleNeedsFeature', section: 'custom_actions', name: 'send-digest', feature: 'digest' },
      { type: 'addProperty', path: ['custom_actions', 'send-digest', 'input', 'properties'], name: 'to' },
    ], s)
    expect((s.draft.custom_actions as any)['send-digest']).toMatchObject({ description: 'Send it.', stop: 'soft', needs_features: ['digest'], input: { properties: { to: { type: 'string' } } } })
    s = run([{ type: 'toggleNeedsFeature', section: 'custom_actions', name: 'send-digest', feature: 'digest' }, { type: 'setCustomAction', name: 'send-digest', field: 'stop', value: undefined }], s)
    expect((s.draft.custom_actions as any)['send-digest']).not.toHaveProperty('needs_features')
    expect((s.draft.custom_actions as any)['send-digest']).not.toHaveProperty('stop')
    s = run([{ type: 'removeCustomAction', name: 'send-digest' }], s)
    expect(s.draft).not.toHaveProperty('custom_actions')
  })
  it('refuses with a reason, and needs_features works on actions too', () => {
    const s = run([{ type: 'addCustomAction', name: 'go-now' }, { type: 'addAction', name: 'list' }, { type: 'addFeature', id: 'f' }])
    const refuse = (a: DesignAction) => { expect(designReducer(s, a)).toBe(s); return explainRefusal(s, a)! }
    expect(refuse({ type: 'addCustomAction', name: 'Bad' })).toMatch(/hyphens/)
    expect(refuse({ type: 'addCustomAction', name: 'go-now' })).toMatch(/already/)
    expect(refuse({ type: 'addCustomAction', name: 'list' })).toMatch(/already/)
    expect(refuse({ type: 'removeCustomAction', name: 'zz' })).toMatch(/no custom action/)
    expect(refuse({ type: 'setCustomAction', name: 'go-now', field: 'description', value: ' ' })).toMatch(/description/)
    expect(refuse({ type: 'setCustomAction', name: 'go-now', field: 'stop', value: 'maybe' })).toMatch(/Stop/)
    expect(refuse({ type: 'toggleNeedsFeature', section: 'actions', name: 'list', feature: 'zz' })).toMatch(/no feature/)
    expect(refuse({ type: 'toggleNeedsFeature', section: 'actions', name: 'zz', feature: 'f' })).toMatch(/no action/)
    const t = run([{ type: 'toggleNeedsFeature', section: 'actions', name: 'list', feature: 'f' }], s)
    expect((t.draft.actions as any).list.needs_features).toEqual(['f'])
    expect(featureUsers(t.draft, 'f')).toEqual(['action "list"'])
  })
})

describe('mailbox port', () => {
  it('adds a mailbox with a read setting that starts off, and edits it', () => {
    let s = run([{ type: 'addMailbox', name: 'inbox' }])
    expect((s.draft.settings as any).inboxRead).toEqual({ type: 'boolean', default: false, help: 'Lets a model read this mailbox.' })
    expect((s.draft.ports as any).inbox).toEqual({ kind: 'mailbox', route: 'imap', read_setting: 'inboxRead' })
    s = run([{ type: 'addMailbox', name: 'work' }], s)
    expect((s.draft.ports as any).work.read_setting).toBe('inboxRead')
    s = run([
      { type: 'setMailbox', port: 'inbox', field: 'route', value: 'gmail' },
      { type: 'setMailbox', port: 'inbox', field: 'window_days', value: 14 },
      { type: 'setMailbox', port: 'inbox', field: 'maxThreads', value: 50 },
      { type: 'setMailbox', port: 'inbox', field: 'folder', value: 'Work' },
      { type: 'addMailboxExclude', port: 'inbox', list: 'exclude_folders', value: 'Spam' },
      { type: 'addMailboxExclude', port: 'inbox', list: 'exclude_senders', value: '@bank.example' },
    ], s)
    expect((s.draft.ports as any).inbox).toMatchObject({ route: 'gmail', window_days: 14, maxThreads: 50, folder: 'Work', exclude_folders: ['Spam'], exclude_senders: ['@bank.example'] })
    s = run([{ type: 'removeMailboxExclude', port: 'inbox', list: 'exclude_folders', value: 'Spam' }, { type: 'setMailbox', port: 'inbox', field: 'window_days', value: undefined }], s)
    expect((s.draft.ports as any).inbox).not.toHaveProperty('exclude_folders')
    expect((s.draft.ports as any).inbox).not.toHaveProperty('window_days')
    expect(fieldChoices(s.draft, catalogue, ['ports', 'inbox', 'route'])).toEqual(['imap', 'apple_mail', 'gmail', 'graph'])
    expect(fieldChoices(s.draft, catalogue, ['ports', 'inbox', 'read_setting'])).toEqual(['inboxRead'])
    expect(validateDraft(s.draft, catalogue).issues.filter((i) => i.path.startsWith('ports'))).toEqual([])
  })
  it('refuses with a reason and returns the same state', () => {
    const s = run([{ type: 'addMailbox', name: 'inbox' }, { type: 'addPort', name: 'docs' }, { type: 'addMailboxExclude', port: 'inbox', list: 'exclude_senders', value: 'a@b.c' }])
    const refuse = (a: DesignAction) => { expect(designReducer(s, a)).toBe(s); return explainRefusal(s, a)! }
    expect(refuse({ type: 'addMailbox', name: 'Bad' })).toMatch(/port name/)
    expect(refuse({ type: 'addMailbox', name: 'inbox' })).toMatch(/already/)
    expect(refuse({ type: 'setMailbox', port: 'docs', field: 'route', value: 'imap' })).toMatch(/not a mailbox/)
    expect(refuse({ type: 'setMailbox', port: 'inbox', field: 'route', value: 'pigeon' })).toMatch(/route/)
    expect(refuse({ type: 'setMailbox', port: 'inbox', field: 'read_setting', value: 'nope' })).toMatch(/boolean setting/)
    expect(refuse({ type: 'setMailbox', port: 'inbox', field: 'window_days', value: 0 })).toMatch(/above zero/)
    expect(refuse({ type: 'setMailbox', port: 'inbox', field: 'window_days', value: 1.5 })).toMatch(/whole number/)
    expect(refuse({ type: 'addMailboxExclude', port: 'inbox', list: 'exclude_senders', value: 'nobody' })).toMatch(/address/)
    expect(refuse({ type: 'addMailboxExclude', port: 'inbox', list: 'exclude_senders', value: 'a@b.c' })).toMatch(/already/)
    expect(refuse({ type: 'addMailboxExclude', port: 'inbox', list: 'exclude_folders', value: '  ' })).toMatch(/Type a name/)
    expect(refuse({ type: 'removeMailboxExclude', port: 'inbox', list: 'exclude_folders', value: 'x' })).toMatch(/not in the list/)
  })
})

describe('report_file config choices', () => {
  const part_ = part('parts.report_file')
  it('offers the settings, list fields and group fields the design has', () => {
    const draft: Draft = {
      settings: { folder: { type: 'string' }, apiKey: { type: 'string', secret: true }, n: { type: 'number' } },
      ports: { docs: { kind: 'folder' } },
      judgements: { notes: { entry: { type: 'object', properties: { path: { type: 'string' }, items: { type: 'array', items: { type: 'object', properties: { what: { type: 'string' }, owner: { type: 'string' } } } } } } } },
    }
    const keys = stepConfigKeys(part_, 'writeReport')
    expect(keys.group_by).toBe('group_field')
    expect(stepConfigOptions(draft, keys, {}, 'folder_setting')).toEqual(['folder'])
    expect(stepConfigOptions(draft, keys, {}, 'title')).toBeUndefined()
    expect(stepConfigOptions(draft, keys, { judgement: 'notes' }, 'items_field')).toEqual(['items'])
    expect(stepConfigOptions(draft, keys, { judgement: 'notes' }, 'group_by')).toEqual(['path'])
    expect(stepConfigOptions(draft, keys, { judgement: 'notes', items_field: 'items' }, 'group_by')).toEqual(['what', 'owner'])
    expect(stepConfigOptional(part_, 'writeReport', 'group_by')).toBe(true)
    expect(stepConfigOptional(part_, 'writeReport', 'title')).toBe(false)
  })
})

describe('export check with the new sections', () => {
  it('refuses features, tools, custom actions in every framework with the validator reason', () => {
    const s = run([{ type: 'addFeature', id: 'a' }, { type: 'addTool', name: 'peek' }, { type: 'addCustomAction', name: 'go-now' }], initialState(starterDraft()))
    for (const c of exportChecks(s.draft, catalogue)) {
      expect(c.ok).toBe(false)
      const paths = c.reasons.map((r) => r.path)
      expect(paths).toEqual(expect.arrayContaining(['features', 'tools', 'custom_actions.go-now']))
    }
  })
})
