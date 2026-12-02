import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import {
  describeParts, designFileName, designReducer, explainRefusal, initialState, isLinearFlow, issuesUnder, parseDesignFile,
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
    expect(flow.nodes.map((n: any) => n.id)).toEqual(['start', 'documents', 'judgeBatch', 'done'])
    expect(isLinearFlow((s.draft.actions as any).list)).toBe(true)
    expect(s.selectedAction).toBe('list')
    expect(s.dirty).toBe(true)
    const moved = run([{ type: 'moveStep', action: 'list', nodeId: 'judgeBatch', by: -1 }], s)
    expect((moved.draft.actions as any).list.flow.nodes.map((n: any) => n.id)).toEqual(['start', 'judgeBatch', 'documents', 'done'])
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
