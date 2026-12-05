import { describe, expect, it } from 'vitest'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import { convertValue, designReducer, expectedEqualsKind, explainRefusal, fieldChoices, initialState, listChoices, parseCondition, parseFlowTree, starterDraft, stateKeys, validateDraft, valueKind } from './design-state'
import type { DesignAction, DesignState, Draft } from './design-state'
import { conditionExpr } from './flow-tree'

const catalogue = partsFile as unknown as PartCatalogue
const part = (id: string) => catalogue.parts.find((p) => p.id === id)!
const run = (actions: DesignAction[], from: DesignState = initialState(starterDraft())) => actions.reduce(designReducer, from)
const flowOf = (s: DesignState, name = 'hello') => (s.draft.actions as any)[name].flow
const ids = (s: DesignState, name = 'hello') => flowOf(s, name).nodes.map((n: any) => n.id)
const issues = (s: DesignState) => validateDraft(s.draft, catalogue).issues.map((i) => `${i.path}: ${i.message}`)

const withInput = run([{ type: 'addActionInput', action: 'hello', name: 'urgent', valueType: 'boolean' }])

describe('flow tree', () => {
  it('reads a straight flow and a flow with an if/else as the same kind of tree', () => {
    const t = parseFlowTree(flowOf(initialState(starterDraft())))!
    expect(t.main).toEqual([])
    const s = run([{ type: 'addCondition', action: 'hello' }], withInput)
    const tree = parseFlowTree(flowOf(s))!
    expect(tree.main.map((i) => i.node.id)).toEqual(['check'])
  })
  it('refuses a flow it cannot show', () => {
    const flow = JSON.parse(JSON.stringify(flowOf(withInput)))
    flow.nodes.splice(1, 0, { id: 'x', type: 'parallel_fork', targets: ['a', 'b'] })
    expect(parseFlowTree(flow)).toBeNull()
    expect(parseFlowTree(undefined)).toBeNull()
    // a branch that never rejoins
    const s = run([{ type: 'addCondition', action: 'hello' }], withInput)
    const f = JSON.parse(JSON.stringify(flowOf(s)))
    f.nodes.push({ id: 'out2', type: 'output' })
    f.nodes.find((n: any) => n.id === 'check').default_target = 'out2'
    expect(parseFlowTree(f)).toBeNull()
  })
})

describe('conditions', () => {
  it('gives an input field to both the input node and the state', () => {
    const f = flowOf(withInput)
    expect(f.state_schema.properties.urgent).toEqual({ type: 'boolean' })
    expect(f.nodes[0].output_schema.properties.urgent).toEqual({ type: 'boolean' })
    expect(issues(withInput)).toEqual([])
    expect(stateKeys((withInput.draft.actions as any).hello)).toEqual([{ key: 'urgent', type: 'boolean' }])
    expect(designReducer(withInput, { type: 'addActionInput', action: 'hello', name: 'urgent', valueType: 'string' })).toBe(withInput)
    expect(designReducer(withInput, { type: 'addActionInput', action: 'hello', name: 'Bad', valueType: 'string' })).toBe(withInput)
  })
  it('keeps the validator green through every edit of a branching flow', () => {
    const steps: DesignAction[] = [
      { type: 'addCondition', action: 'hello' },
      { type: 'addCondition', action: 'hello', into: { condition: 'check', side: 'yes' }, key: 'urgent' },
      { type: 'addCondition', action: 'hello', into: { condition: 'check', side: 'no' } },
      { type: 'setCondition', action: 'hello', nodeId: 'check2', key: 'urgent', op: '!=', value: false },
      { type: 'moveStep', action: 'hello', nodeId: 'check', by: -1 },
      { type: 'moveStepInto', action: 'hello', nodeId: 'check3', into: { condition: 'check', side: 'yes' } },
      { type: 'removeStep', action: 'hello', nodeId: 'check2' },
      { type: 'removeStep', action: 'hello', nodeId: 'check' },
    ]
    let s = withInput
    for (const a of steps) {
      const next = designReducer(s, a)
      if (a.type === 'moveStep') expect(next).toBe(s) // a lone item cannot move
      s = next
      expect(issues(s)).toEqual([])
      expect(parseFlowTree(flowOf(s))).not.toBeNull()
    }
    expect(ids(s)).toEqual(['start', 'done'])
  })
  it('puts new conditions where they were asked and wires both targets', () => {
    const s = run([
      { type: 'addCondition', action: 'hello' },
      { type: 'addCondition', action: 'hello', into: { condition: 'check', side: 'no' } },
    ], withInput)
    const f = flowOf(s)
    expect(ids(s)).toEqual(['start', 'check', 'check2', 'done'])
    const check = f.nodes.find((n: any) => n.id === 'check')
    expect(check.branches[0]).toEqual({ condition: { type: 'expr', expr: '$.state.urgent == true' }, target: 'done' })
    expect(check.default_target).toBe('check2')
    const check2 = f.nodes.find((n: any) => n.id === 'check2')
    expect([check2.branches[0].target, check2.default_target]).toEqual(['done', 'done'])
    expect(f.edges).toEqual([{ type: 'direct', from: 'start', to: 'check' }])
    expect(f.edges.some((e: any) => e.from === 'check')).toBe(false)
  })
  it('puts a step inside a branch, moves it across and removes the condition with it', () => {
    let s = run([
      { type: 'addSetting', name: 'folder' }, { type: 'addPort', name: 'docs' },
      { type: 'addCondition', action: 'hello' },
      { type: 'addStep', action: 'hello', part: part('parts.documents'), operation: 'listDocuments', into: { condition: 'check', side: 'yes' } },
    ], withInput)
    expect(ids(s)).toEqual(['start', 'check', 'documents', 'done'])
    const tree = parseFlowTree(flowOf(s))!
    expect(tree.main[0]!.kind === 'condition' && tree.main[0]!.yes.map((i) => i.node.id)).toEqual(['documents'])
    // the step edges are consistent: it flows to the join
    expect(flowOf(s).edges).toContainEqual({ type: 'direct', from: 'documents', to: 'done' })
    s = run([{ type: 'setStepConfig', action: 'hello', nodeId: 'documents', key: 'port', value: 'docs' }], s)
    expect((flowOf(s).nodes[2].config as any).port).toBe('docs')
    s = run([{ type: 'moveStepInto', action: 'hello', nodeId: 'documents', into: { condition: 'check', side: 'no' } }], s)
    const t2 = parseFlowTree(flowOf(s))!.main[0]!
    expect(t2.kind === 'condition' && [t2.yes.length, t2.no.length]).toEqual([0, 1])
    s = run([{ type: 'moveStepInto', action: 'hello', nodeId: 'documents' }], s)
    expect(ids(s)).toEqual(['start', 'check', 'documents', 'done'])
    s = run([{ type: 'moveStep', action: 'hello', nodeId: 'documents', by: -1 }], s)
    expect(ids(s)).toEqual(['start', 'documents', 'check', 'done'])
    s = run([{ type: 'removeStep', action: 'hello', nodeId: 'check' }], s)
    expect(ids(s)).toEqual(['start', 'documents', 'done'])
  })
  it('refuses what it cannot do, with the same state and a reason', () => {
    const none = initialState(starterDraft())
    expect(explainRefusal(none, { type: 'addCondition', action: 'hello' })).toMatch(/input field/)
    expect(designReducer(none, { type: 'addCondition', action: 'hello' })).toBe(none)
    const s = run([{ type: 'addCondition', action: 'hello' }], withInput)
    expect(explainRefusal(s, { type: 'addCondition', action: 'hello', into: { condition: 'nope', side: 'yes' } })).toMatch(/no condition/)
    expect(explainRefusal(s, { type: 'addCondition', action: 'hello', key: 'ghost' })).toMatch(/not a key/)
    expect(explainRefusal(s, { type: 'setCondition', action: 'hello', nodeId: 'start', key: 'urgent', op: '==', value: true })).toMatch(/not a condition/)
    expect(explainRefusal(s, { type: 'setCondition', action: 'hello', nodeId: 'check', key: 'urgent', op: '==', value: `a'b"c` })).toMatch(/cannot be written/)
    const nested = run([{ type: 'addCondition', action: 'hello', into: { condition: 'check', side: 'yes' } }], s)
    expect(explainRefusal(nested, { type: 'moveStepInto', action: 'hello', nodeId: 'check', into: { condition: 'check2', side: 'yes' } })).toMatch(/into itself/)
    expect(designReducer(nested, { type: 'moveStepInto', action: 'hello', nodeId: 'check', into: { condition: 'check2', side: 'yes' } })).toBe(nested)
    const odd = JSON.parse(JSON.stringify(s.draft)) as Draft
    ;(odd.actions as any).hello.flow.nodes.splice(1, 0, { id: 'c', type: 'condition' })
    expect(explainRefusal(initialState(odd), { type: 'addCondition', action: 'hello' })).toMatch(/branches/)
  })
  it('builds and reads condition expressions', () => {
    expect(parseCondition('$.state.a == true')).toEqual({ key: 'a', op: '==', value: true })
    expect(parseCondition("$.state.a != 'x y'")).toEqual({ key: 'a', op: '!=', value: 'x y' })
    expect(parseCondition('$.state.n == -2.5')).toEqual({ key: 'n', op: '==', value: -2.5 })
    expect(parseCondition('a == 1')).toBeNull()
    expect(conditionExpr({ key: 'a', op: '==', value: 'it\'s' })).toBe('$.state.a == "it\'s"')
    expect(conditionExpr({ key: 'a', op: '==', value: 3 })).toBe('$.state.a == 3')
    // every built expression is accepted by the validator
    for (const [type, value] of [['string', 'hi'], ['number', 4], ['integer', 0]] as const) {
      let s = run([{ type: 'addActionInput', action: 'hello', name: 'v', valueType: type }, { type: 'addCondition', action: 'hello', key: 'v' }])
      s = run([{ type: 'setCondition', action: 'hello', nodeId: 'check', key: 'v', op: '==', value }], s)
      expect(issues(s)).toEqual([])
    }
  })
})

describe('pickers and typed values', () => {
  it('toggles model backends and keeps the backend setting in step', () => {
    let s = run([{ type: 'addModel' }])
    s = run([{ type: 'toggleBackend', backend: 'openai' }, { type: 'toggleBackend', backend: 'proxy' }], s)
    expect((s.draft.model as any).backends).toEqual(['anthropic', 'openai', 'proxy'])
    expect((s.draft.settings as any).backend.choices).toEqual(['anthropic', 'openai', 'proxy'])
    expect(issues(s)).toEqual([])
    s = run([{ type: 'toggleBackend', backend: 'anthropic' }], s)
    expect((s.draft.settings as any).backend.default).toBe('openai')
    expect(issues(s)).toEqual([])
    const one = run([{ type: 'addModel' }])
    expect(designReducer(one, { type: 'toggleBackend', backend: 'anthropic' })).toBe(one)
    expect(designReducer(initialState(), { type: 'toggleBackend', backend: 'openai' }).draft.model).toBeUndefined()
    expect(listChoices(s.draft, ['model', 'backends'])).toContain('claude-cli')
  })
  it('picks extractors for a folder port from the extractor ports', () => {
    let s = run([{ type: 'addSetting', name: 'folder' }, { type: 'addPort', name: 'docs' }, { type: 'addExtractor', name: 'word' }])
    expect(listChoices(s.draft, ['ports', 'docs', 'extractors'])).toEqual(['word'])
    s = run([{ type: 'toggleExtractor', port: 'docs', extractor: 'word' }], s)
    expect((s.draft.ports as any).docs.extractors).toEqual(['word'])
    expect(issues(s)).toEqual([])
    s = run([{ type: 'toggleExtractor', port: 'docs', extractor: 'word' }], s)
    expect('extractors' in (s.draft.ports as any).docs).toBe(false)
    expect(designReducer(s, { type: 'toggleExtractor', port: 'docs', extractor: 'docs' })).toBe(s)
    expect(designReducer(s, { type: 'toggleExtractor', port: 'word', extractor: 'word' })).toBe(s)
  })
  it('keeps the type of plan.where.equals and converts it on request', () => {
    const base = run([
      { type: 'addSetting', name: 'folder' }, { type: 'addPort', name: 'docs' }, { type: 'addRecords', name: 'judged' },
      { type: 'addJudgement', name: 'triage' }, { type: 'addDecision', name: 'move', operation: 'move' },
    ])
    expect(expectedEqualsKind(base.draft, 'move')).toBeUndefined() // field needsAction is not in the entry yet
    const s = run([{ type: 'set', path: ['judgements', 'triage', 'source', 'port'], value: 'docs' }, { type: 'set', path: ['judgements', 'triage', 'records'], value: 'judged' }, { type: 'addProperty', path: ['judgements', 'triage', 'entry', 'properties'], name: 'needsAction' }, { type: 'set', path: ['judgements', 'triage', 'entry', 'properties', 'needsAction', 'type'], value: 'boolean' }], base)
    expect(expectedEqualsKind(s.draft, 'move')).toBe('boolean')
    const where = (x: DesignState) => (x.draft.decisions as any).move.plan.where.equals
    expect(where(s)).toBe(true)
    const asText = run([{ type: 'setEqualsKind', decision: 'move', kind: 'string' }], s)
    expect(where(asText)).toBe('true')
    expect(validateDraft(asText.draft, catalogue).issues.some((i) => i.path.endsWith('where.equals'))).toBe(true)
    const back = run([{ type: 'setEqualsKind', decision: 'move', kind: 'boolean' }], asText)
    expect(where(back)).toBe(true)
    expect(validateDraft(back.draft, catalogue).issues.some((i) => i.path.endsWith('where.equals'))).toBe(false)
    expect(where(run([{ type: 'setEqualsKind', decision: 'move', kind: 'number' }], s))).toBe(1)
    expect(designReducer(s, { type: 'setEqualsKind', decision: 'ghost', kind: 'number' })).toBe(s)
  })
  it('converts scalars', () => {
    expect(convertValue('5', 'number')).toBe(5)
    expect(convertValue('abc', 'number')).toBe(0)
    expect(convertValue(1, 'boolean')).toBe(true)
    expect(convertValue(false, 'string')).toBe('false')
    expect([valueKind(true), valueKind(2), valueKind('x')]).toEqual(['boolean', 'number', 'string'])
    expect(fieldChoices(starterDraft(), catalogue, ['identity', 'name'])).toBeUndefined()
  })
})
