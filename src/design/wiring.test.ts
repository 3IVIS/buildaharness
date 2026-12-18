import { describe, expect, it } from 'vitest'
import partsFile from '@buildaharness/nodes/parts.json'
import type { CataloguePart, PartCatalogue } from '@buildaharness/flow-spec/design'
import { designReducer, explainRefusal, initialState, starterDraft, type DesignState } from './design-state'
import { availableKeys, stepIo, typesAgree, wiredKey } from './wiring'

const cat = partsFile as unknown as PartCatalogue
const part = (id: string): CataloguePart => cat.parts.find((p) => p.id === id)!
type Obj = Record<string, any>

const afterAdding = (...steps: [string, string][]): DesignState => {
  let s = initialState(starterDraft())
  for (const [id, op] of steps) s = designReducer(s, { type: 'addStep', action: 'hello', part: part(id), operation: op })
  return s
}
const flowOf = (s: DesignState): Obj => (s.draft.actions as Obj).hello.flow
const node = (s: DesignState, id: string): Obj => flowOf(s).nodes.find((n: Obj) => n.id === id)

describe('what a part takes and gives', () => {
  it('lists the inputs a person wires (not what the design supplies) and the outputs', () => {
    const io = stepIo(part('parts.judge_batch'), 'judgeBatch')
    expect(io.inputs.map((i) => i.name)).toEqual(['items', 'again'])
    expect(io.inputs.find((i) => i.name === 'items')).toMatchObject({ required: true, type: 'array' })
    expect(io.inputs.find((i) => i.name === 'again')?.required).toBe(false)
    expect(io.outputs.map((o) => o.name)).toContain('written')
  })
  it('agrees on types the way the checker does', () => {
    expect(typesAgree('array', 'array')).toBe(true)
    expect(typesAgree('integer', 'number')).toBe(true)
    expect(typesAgree('array', 'string')).toBe(false)
    expect(typesAgree(undefined, 'string')).toBe(true)
  })
  it('reads a state reference', () => {
    expect(wiredKey('$.state.documents')).toBe('documents')
    expect(wiredKey('documents')).toBeUndefined()
    expect(wiredKey(5 as never)).toBeUndefined()
  })
})

describe('a step added from the palette is wired', () => {
  const s = afterAdding(['parts.documents', 'listDocuments'], ['parts.judge_batch', 'judgeBatch'])
  it('sends its outputs to state keys named after them, and adds the keys to the flow\'s state', () => {
    expect(node(s, 'documents').output_map.documents).toBe('documents')
    expect(flowOf(s).state_schema.properties.documents).toEqual({ type: 'array' })
    expect(node(s, 'judge_batch').output_map.written).toBe('written')
  })
  it('connects an input to the nearest earlier output that fits: the documents just listed', () => {
    expect(node(s, 'judge_batch').input_map).toEqual({ items: '$.state.documents' })
  })
  it('gives a second use of a part its own state keys, not the first one\'s', () => {
    const t = afterAdding(['parts.documents', 'listDocuments'], ['parts.documents', 'listDocuments'])
    const [first, second] = flowOf(t).nodes.filter((n: Obj) => n.node_id === 'parts.documents')
    expect(first.output_map.documents).toBe('documents')
    expect(second.output_map.documents).toBe('documents_2')
    expect(flowOf(t).state_schema.properties.documents_2).toEqual({ type: 'array' })
  })
  it('wires nothing when there is nothing earlier that fits', () => {
    const t = afterAdding(['parts.judge_batch', 'judgeBatch'])
    expect(node(t, 'judge_batch').input_map).toBeUndefined()
  })
})

describe('changing where an input comes from', () => {
  const base = afterAdding(['parts.documents', 'listDocuments'], ['parts.judge_batch', 'judgeBatch'])
  it('connects an input to another state key, and to nothing', () => {
    const a = designReducer(base, { type: 'wireInput', action: 'hello', nodeId: 'judge_batch', key: 'items', stateKey: 'skipped' })
    expect(node(a, 'judge_batch').input_map.items).toBe('$.state.skipped')
    const b = designReducer(a, { type: 'wireInput', action: 'hello', nodeId: 'judge_batch', key: 'items', stateKey: undefined })
    expect(node(b, 'judge_batch').input_map).toBeUndefined()
  })
  it('refuses a key the flow\'s state does not have, and a node that is not a step', () => {
    expect(explainRefusal(base, { type: 'wireInput', action: 'hello', nodeId: 'judge_batch', key: 'items', stateKey: 'nope' })).toMatch(/not a key/)
    expect(explainRefusal(base, { type: 'wireInput', action: 'hello', nodeId: 'start', key: 'items', stateKey: 'documents' })).toMatch(/not a step/)
  })
  it('lists the keys a step can read, nearest producer first', () => {
    const keys = availableKeys(flowOf(base), [node(base, 'start'), node(base, 'documents')])
    expect(keys[0]).toMatchObject({ key: 'documents', by: 'documents' })
    expect(keys.map((k) => k.key)).toEqual(['documents', 'skipped', 'truncated'])
  })
})
