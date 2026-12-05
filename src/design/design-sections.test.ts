import { describe, expect, it } from 'vitest'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import partsFile from '@buildaharness/nodes/parts.json'
import { designReducer, exportChecks, initialState, validateDraft } from './design-state'
import type { DesignAction, DesignState, Draft } from './design-state'
import { explainSectionRefusal, featuresOfKind, optInSwitches, persistedStores, stageUseOptions } from './design-sections'

const catalogue = partsFile as unknown as PartCatalogue
const run = (actions: DesignAction[], from: DesignState = initialState()) => actions.reduce(designReducer, from)
const any = (d: Draft) => d as any

/** A design with what the sections need: two kept stores, a tool, a mailbox, features. */
function base(): DesignState {
  return run([
    { type: 'addRecords', name: 'facts' },
    { type: 'addRecords', name: 'plans' },
    { type: 'addRecords', name: 'goals' },
    { type: 'addRecords', name: 'paused' },
    { type: 'addTool', name: 'read_file' },
    { type: 'addTool', name: 'send_note' },
    { type: 'addFeature', id: 'digest', kind: 'switch' },
    { type: 'addFeature', id: 'writeMode', kind: 'mode' },
    { type: 'setFeature', id: 'writeMode', field: 'choices', value: ['staged', 'auto'] },
    { type: 'addMailbox', name: 'inbox' },
  ])
}
/** Asserts a refused action returns the very same state, with a reason. */
function refused(s: DesignState, a: DesignAction, reason: RegExp) {
  expect(explainSectionRefusal(s, a)).toMatch(reason)
  expect(designReducer(s, a)).toBe(s)
}

describe('loops', () => {
  it('adds a loop over the tools and edits every field', () => {
    let s = run([{ type: 'addLoop', name: 'chat' }], base())
    expect(any(s.draft).loops.chat).toEqual({ system: expect.any(String), tools: ['read_file'], max_steps: 8 })
    s = run([
      { type: 'setLoop', name: 'chat', field: 'description', value: 'Answers' },
      { type: 'setLoop', name: 'chat', field: 'system', value: 'Be brief.' },
      { type: 'setLoop', name: 'chat', field: 'max_steps', value: 12 },
      { type: 'setLoop', name: 'chat', field: 'on_out_of_steps', value: 'escalate' },
      { type: 'setLoop', name: 'chat', field: 'gate', value: 'digest' },
      { type: 'setLoop', name: 'chat', field: 'pause', value: 'paused' },
      { type: 'toggleLoopTool', name: 'chat', tool: 'send_note' },
    ], s)
    expect(any(s.draft).loops.chat).toEqual({
      description: 'Answers', system: 'Be brief.', tools: ['read_file', 'send_note'], max_steps: 12,
      guards: { on_out_of_steps: 'escalate' }, gate: { control_state: 'digest' }, pause: { records: 'paused' },
    })
    s = run([{ type: 'setLoop', name: 'chat', field: 'gate', value: null }, { type: 'setLoop', name: 'chat', field: 'on_out_of_steps', value: undefined }], s)
    expect(any(s.draft).loops.chat.gate).toEqual({})
    expect(any(s.draft).loops.chat.guards).toBeUndefined()
    s = run([{ type: 'setLoop', name: 'chat', field: 'gate', value: false }, { type: 'setLoop', name: 'chat', field: 'pause', value: undefined }], s)
    expect(any(s.draft).loops.chat.gate).toEqual({ control_state: false })
    expect(any(s.draft).loops.chat.pause).toBeUndefined()
    s = run([{ type: 'setLoop', name: 'chat', field: 'gate', value: undefined }, { type: 'toggleLoopTool', name: 'chat', tool: 'read_file' }], s)
    expect(any(s.draft).loops.chat.gate).toBeUndefined()
    expect(any(s.draft).loops.chat.tools).toEqual(['send_note'])
  })
  it('refuses with the same state', () => {
    const s = run([{ type: 'addLoop', name: 'chat' }], base())
    refused(initialState(), { type: 'addLoop', name: 'chat' }, /add a tool first/)
    refused(s, { type: 'addLoop', name: 'Bad' }, /lower-case/)
    refused(s, { type: 'addLoop', name: 'chat' }, /already a loop/)
    refused(s, { type: 'removeLoop', name: 'nope' }, /no loop/)
    refused(s, { type: 'setLoop', name: 'nope', field: 'system', value: 'x' }, /no loop/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'system', value: ' ' }, /instructions/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'max_steps', value: 51 }, /1 to 50/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'max_steps', value: 1.5 }, /whole number/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'on_out_of_steps', value: 'stop' }, /summarizes or escalates/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'gate', value: 'writeMode' }, /switch feature/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'gate', value: 'ghost' }, /no feature/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'pause', value: 'nope' }, /no records/)
    refused(run([{ type: 'addRecords', name: 'temp' }, { type: 'set', path: ['records', 'temp', 'persist'], value: false }], s), { type: 'setLoop', name: 'chat', field: 'pause', value: 'temp' }, /survive a restart/)
    refused(s, { type: 'setLoop', name: 'chat', field: 'bogus' as never, value: 1 }, /not a field/)
    refused(s, { type: 'toggleLoopTool', name: 'chat', tool: 'read_file' }, /at least one tool/)
    refused(s, { type: 'toggleLoopTool', name: 'chat', tool: 'ghost' }, /no tool/)
    refused(s, { type: 'toggleLoopTool', name: 'nope', tool: 'read_file' }, /no loop/)
  })
  it('refuses to remove a loop a turn stage uses, and removes it otherwise', () => {
    let s = run([{ type: 'addLoop', name: 'chat' }, { type: 'addTurn', name: 'main' }], base())
    refused(s, { type: 'removeLoop', name: 'chat' }, /used by the turn stage main\.chat/)
    s = run([{ type: 'removeTurn', name: 'main' }, { type: 'removeLoop', name: 'chat' }], s)
    expect(any(s.draft).loops).toBeUndefined()
  })
  it('shows the validator problem for an outward tool without a gate', () => {
    let s = run([{ type: 'setTool', name: 'send_note', field: 'effect', value: 'outward' }, { type: 'addLoop', name: 'chat' }, { type: 'toggleLoopTool', name: 'chat', tool: 'send_note' }], base())
    expect(validateDraft(s.draft, catalogue).issues.some((i) => i.path === 'loops.chat.gate')).toBe(true)
    s = run([{ type: 'setLoop', name: 'chat', field: 'gate', value: null }], s)
    expect(validateDraft(s.draft, catalogue).issues.some((i) => i.path === 'loops.chat.gate')).toBe(false)
  })
})

describe('memory, plans and goals', () => {
  it('adds each on a free kept store and edits it', () => {
    let s = run([{ type: 'addMemory' }, { type: 'addPlans' }, { type: 'addGoals' }], base())
    expect(any(s.draft).memory.store).toBe('facts')
    expect(any(s.draft).plans.store).toBe('plans')
    expect(any(s.draft).goals.store).toBe('goals')
    s = run([
      { type: 'setMemory', field: 'write_mode', value: 'auto' },
      { type: 'setMemory', field: 'write_gate', value: true },
      { type: 'setMemory', field: 'audit_log', value: 'digest' },
      { type: 'setMemory', field: 'budget_chars', value: 2000 },
      { type: 'setMemory', field: 'digest', value: 'digest' },
      { type: 'setMemory', field: 'reviewer', value: 'digest' },
      { type: 'setMemory', field: 'reviewer_every', value: 5 },
      { type: 'setPlans', field: 'feature', value: 'writeMode' },
      { type: 'setPlans', field: 'max_tasks', value: 6 },
      { type: 'setGoals', field: 'feature', value: 'digest' },
      { type: 'setGoals', field: 'store', value: 'paused' },
    ], s)
    expect(any(s.draft).memory).toEqual({ store: 'facts', write_mode: 'auto', write_gate: true, audit_log: 'digest', budget_chars: 2000, digest: { feature: 'digest' }, reviewer: { feature: 'digest', every: 5 } })
    expect(any(s.draft).plans).toEqual({ store: 'plans', feature: 'writeMode', max_tasks: 6 })
    expect(any(s.draft).goals).toEqual({ store: 'paused', feature: 'digest' })
    // the mode and the mode feature say the same thing: setting one drops the other
    s = run([{ type: 'setMemory', field: 'write_mode_feature', value: undefined }, { type: 'setMemory', field: 'write_gate', value: false }, { type: 'setMemory', field: 'reviewer', value: 'digest' }, { type: 'setMemory', field: 'digest', value: undefined }], s)
    expect(any(s.draft).memory.write_gate).toBeUndefined()
    expect(any(s.draft).memory.digest).toBeUndefined()
    expect(any(s.draft).memory.reviewer.every).toBe(5)
    s = run([{ type: 'setMemory', field: 'write_mode_feature', value: 'writeMode' }], s)
    expect(any(s.draft).memory.write_mode).toBeUndefined()
    expect(any(s.draft).memory.write_mode_feature).toBe('writeMode')
    s = run([{ type: 'setMemory', field: 'write_mode', value: 'staged' }], s)
    expect(any(s.draft).memory.write_mode_feature).toBeUndefined()
    s = run([{ type: 'setMemory', field: 'reviewer_every', value: undefined }, { type: 'setMemory', field: 'store', value: 'paused' }], s)
    expect(any(s.draft).memory.reviewer).toEqual({ feature: 'digest' })
    expect(any(s.draft).memory.store).toBe('paused')
  })
  it('refuses a store that is missing, not kept or shared, and a second section', () => {
    const s = run([{ type: 'addMemory' }, { type: 'addPlans' }, { type: 'addGoals' }], base())
    refused(initialState(), { type: 'addMemory' }, /records store that is kept/)
    refused(s, { type: 'addMemory' }, /already has memory/)
    refused(s, { type: 'addPlans' }, /already has plans/)
    refused(s, { type: 'addGoals' }, /already has goals/)
    refused(base(), { type: 'addMemory', store: 'ghost' }, /no records/)
    const shared = run([{ type: 'addPlans', store: 'facts' }], base())
    refused(shared, { type: 'addMemory', store: 'facts' }, /already the store of plans/)
    refused(shared, { type: 'addGoals', store: 'facts' }, /already the store of plans/)
    refused(s, { type: 'setPlans', field: 'store', value: 'goals' }, /already the store of goals/)
    refused(s, { type: 'setGoals', field: 'store', value: 'plans' }, /already the store of plans/)
    refused(s, { type: 'setMemory', field: 'store', value: 'ghost' }, /no records/)
    refused(s, { type: 'setMemory', field: 'write_mode', value: 'whenever' }, /auto, staged or user_only/)
    refused(s, { type: 'setMemory', field: 'write_mode_feature', value: 'digest' }, /mode feature/)
    refused(s, { type: 'setMemory', field: 'write_gate', value: 'writeMode' }, /switch feature/)
    refused(s, { type: 'setMemory', field: 'audit_log', value: 'ghost' }, /no feature/)
    refused(s, { type: 'setMemory', field: 'budget_chars', value: 10 }, /200 to 100000/)
    refused(s, { type: 'setMemory', field: 'digest', value: 'writeMode' }, /switch feature/)
    refused(s, { type: 'setMemory', field: 'reviewer_every', value: 5 }, /reviewer switch first/)
    refused(s, { type: 'setMemory', field: 'bogus' as never, value: 1 }, /not a field/)
    refused(s, { type: 'setPlans', field: 'max_tasks', value: 0 }, /1 to 100/)
    refused(s, { type: 'setPlans', field: 'feature', value: 'ghost' }, /no feature/)
    refused(s, { type: 'setGoals', field: 'feature', value: 'writeMode' }, /switch feature/)
    refused(initialState(), { type: 'setMemory', field: 'budget_chars', value: 300 }, /no memory/)
    refused(initialState(), { type: 'setPlans', field: 'max_tasks', value: 3 }, /no plans/)
    refused(initialState(), { type: 'setGoals', field: 'feature', value: undefined }, /no goals/)
    refused(initialState(), { type: 'removeMemory' }, /no memory/)
  })
  it('refuses a digest or reviewer that is on by default or locked', () => {
    let s = run([{ type: 'addMemory' }, { type: 'addFeature', id: 'always', kind: 'switch' }, { type: 'setFeature', id: 'always', field: 'default', value: true }], base())
    refused(s, { type: 'setMemory', field: 'digest', value: 'always' }, /off by default/)
    s = run([{ type: 'addFeature', id: 'fixed', kind: 'switch' }, { type: 'setFeature', id: 'fixed', field: 'locked', value: true }], s)
    refused(s, { type: 'setMemory', field: 'reviewer', value: 'fixed' }, /locked/)
    expect(optInSwitches(s.draft)).toEqual(['digest'])
    expect(featuresOfKind(s.draft, 'mode')).toEqual(['writeMode'])
    expect(persistedStores(s.draft)).toEqual(['facts', 'plans', 'goals', 'paused'])
  })
  it('refuses removal while a turn stage uses the section, and removes it otherwise', () => {
    let s = run([{ type: 'addMemory' }, { type: 'addPlans' }, { type: 'addGoals' }, { type: 'addTurn', name: 'main' }, { type: 'addTurnStage', turn: 'main', use: 'memory' }, { type: 'addTurnStage', turn: 'main', use: 'plans' }, { type: 'addTurnStage', turn: 'main', use: 'goals' }], base())
    refused(s, { type: 'removeMemory' }, /used by the turn stage main\.memory/)
    refused(s, { type: 'removePlans' }, /used by the turn stage/)
    refused(s, { type: 'removeGoals' }, /used by the turn stage/)
    s = run([{ type: 'removeTurn', name: 'main' }, { type: 'removeMemory' }, { type: 'removePlans' }, { type: 'removeGoals' }], s)
    expect(any(s.draft).memory).toBeUndefined()
    expect(any(s.draft).plans).toBeUndefined()
    expect(any(s.draft).goals).toBeUndefined()
  })
})

describe('turn', () => {
  it('starts with a reply stage, adds, moves, edits and removes stages', () => {
    let s = run([{ type: 'addTurn', name: 'main' }], base())
    expect(any(s.draft).turn.main.stages).toEqual([{ id: 'reply', use: 'app:reply' }])
    s = run([{ type: 'addLoop', name: 'chat' }, { type: 'addTurn', name: 'loopy' }], s)
    expect(any(s.draft).turn.loopy.stages).toEqual([{ id: 'chat', use: 'loop:chat' }])
    expect(stageUseOptions(s.draft)).toEqual(['classify', 'memory', 'plans', 'goals', 'audit', 'loop:chat'])
    s = run([
      { type: 'addTurnStage', turn: 'loopy', use: 'classify' },
      { type: 'addTurnStage', turn: 'loopy', use: 'loop:chat' },
      { type: 'addTurnStage', turn: 'loopy', use: 'app:tidy', id: 'cleanup' },
      { type: 'moveTurnStage', turn: 'loopy', id: 'classify', by: -1 },
      { type: 'setTurnStage', turn: 'loopy', id: 'cleanup', field: 'pauses', value: ['needs_x'] },
    ], s)
    expect(any(s.draft).turn.loopy.stages).toEqual([{ id: 'classify', use: 'classify' }, { id: 'chat', use: 'loop:chat' }, { id: 'chat2', use: 'loop:chat' }, { id: 'cleanup', use: 'app:tidy', pauses: ['needs_x'] }])
    s = run([{ type: 'moveTurnStage', turn: 'loopy', id: 'classify', by: 1 }, { type: 'setTurnStage', turn: 'loopy', id: 'cleanup', field: 'use', value: 'app:other' }, { type: 'removeTurnStage', turn: 'loopy', id: 'chat2' }], s)
    expect(any(s.draft).turn.loopy.stages).toEqual([{ id: 'chat', use: 'loop:chat' }, { id: 'classify', use: 'classify' }, { id: 'cleanup', use: 'app:other' }])
    s = run([{ type: 'setTurnStage', turn: 'loopy', id: 'cleanup', field: 'pauses', value: undefined }], s)
    expect(any(s.draft).turn.loopy.stages[2]).toEqual({ id: 'cleanup', use: 'app:other' })
  })
  it('edits the classifier and the audit, and refuses removing what a stage uses', () => {
    let s = run([{ type: 'addTurn', name: 'main' }, { type: 'addTurnStage', turn: 'main', use: 'classify' }, { type: 'addTurnStage', turn: 'main', use: 'audit' }], base())
    expect(validateDraft(s.draft, catalogue).issues.some((i) => /needs the turn's `classifier`/.test(i.message))).toBe(true)
    s = run([
      { type: 'setTurn', name: 'main', field: 'description', value: 'One turn' },
      { type: 'setTurn', name: 'main', field: 'classifier', value: true },
      { type: 'setTurn', name: 'main', field: 'classifier_system', value: 'Classify.' },
      { type: 'setTurn', name: 'main', field: 'classifier_intents', value: ['chat', 'plan'] },
      { type: 'setTurn', name: 'main', field: 'audit', value: true },
      { type: 'setTurn', name: 'main', field: 'audit_prompt', value: 'Claims?' },
      { type: 'setTurn', name: 'main', field: 'audit_responds_prompt', value: 'Answers?' },
      { type: 'setTurn', name: 'main', field: 'audit_feature', value: 'digest' },
    ], s)
    expect(any(s.draft).turn.main).toMatchObject({ description: 'One turn', classifier: { system: 'Classify.', intents: ['chat', 'plan'] }, audit: { audit_prompt: 'Claims?', responds_prompt: 'Answers?', feature: 'digest' } })
    refused(s, { type: 'setTurn', name: 'main', field: 'classifier', value: undefined }, /still classifies/)
    refused(s, { type: 'setTurn', name: 'main', field: 'audit', value: undefined }, /still audits/)
    // switching it on again changes nothing
    expect(designReducer(s, { type: 'setTurn', name: 'main', field: 'classifier', value: true })).toBe(s)
    s = run([{ type: 'removeTurnStage', turn: 'main', id: 'classify' }, { type: 'removeTurnStage', turn: 'main', id: 'audit' }, { type: 'setTurn', name: 'main', field: 'classifier', value: undefined }, { type: 'setTurn', name: 'main', field: 'audit_feature', value: undefined }, { type: 'setTurn', name: 'main', field: 'audit', value: undefined }, { type: 'setTurn', name: 'main', field: 'description', value: undefined }], s)
    expect(any(s.draft).turn.main).toEqual({ stages: [{ id: 'reply', use: 'app:reply' }] })
  })
  it('refuses with the same state', () => {
    const s = run([{ type: 'addLoop', name: 'chat' }, { type: 'addTurn', name: 'main' }, { type: 'setTurn', name: 'main', field: 'classifier', value: true }, { type: 'setTurn', name: 'main', field: 'audit', value: true }], base())
    refused(s, { type: 'addTurn', name: 'main' }, /already a turn/)
    refused(s, { type: 'addTurn', name: '1' }, /lower-case/)
    refused(s, { type: 'removeTurn', name: 'x' }, /no turn/)
    refused(s, { type: 'setTurn', name: 'x', field: 'description', value: 'a' }, /no turn/)
    refused(s, { type: 'setTurn', name: 'main', field: 'classifier_system', value: '' }, /what it is asked/)
    refused(s, { type: 'setTurn', name: 'main', field: 'classifier_intents', value: [] }, /at least one intent/)
    refused(s, { type: 'setTurn', name: 'main', field: 'classifier_intents', value: ['Bad'] }, /lower-case/)
    refused(s, { type: 'setTurn', name: 'main', field: 'classifier_intents', value: ['a', 'a'] }, /twice/)
    refused(s, { type: 'setTurn', name: 'main', field: 'audit_prompt', value: '' }, /question/)
    refused(s, { type: 'setTurn', name: 'main', field: 'audit_feature', value: 'writeMode' }, /switch feature/)
    refused(s, { type: 'setTurn', name: 'main', field: 'bogus' as never, value: 1 }, /not a field/)
    const bare = run([{ type: 'addTurn', name: 'plain' }], base())
    refused(bare, { type: 'setTurn', name: 'plain', field: 'classifier_system', value: 'x' }, /no classifier/)
    refused(bare, { type: 'setTurn', name: 'plain', field: 'classifier_intents', value: ['a'] }, /no classifier/)
    refused(bare, { type: 'setTurn', name: 'plain', field: 'audit_prompt', value: 'x' }, /no reply audit/)
    refused(bare, { type: 'setTurn', name: 'plain', field: 'audit_feature', value: undefined }, /no reply audit/)
    refused(s, { type: 'addTurnStage', turn: 'x', use: 'memory' }, /no turn/)
    refused(s, { type: 'addTurnStage', turn: 'main', use: 'loop:ghost' }, /not one of the design's loops/)
    refused(s, { type: 'addTurnStage', turn: 'main', use: 'app:Bad' }, /app stage/)
    refused(s, { type: 'addTurnStage', turn: 'main', use: 'dance' }, /not a stage/)
    refused(s, { type: 'addTurnStage', turn: 'main', use: 'memory', id: 'respond' }, /ends with/)
    refused(s, { type: 'addTurnStage', turn: 'main', use: 'memory', id: 'chat' }, /already a stage/)
    refused(s, { type: 'addTurnStage', turn: 'main', use: 'memory', id: 'Bad' }, /lower-case/)
    refused(s, { type: 'removeTurnStage', turn: 'main', id: 'chat' }, /at least one stage/)
    refused(s, { type: 'removeTurnStage', turn: 'main', id: 'ghost' }, /no stage/)
    refused(s, { type: 'removeTurnStage', turn: 'x', id: 'chat' }, /no turn/)
    refused(s, { type: 'moveTurnStage', turn: 'main', id: 'chat', by: -1 }, /further/)
    refused(s, { type: 'moveTurnStage', turn: 'main', id: 'chat', by: 1 }, /further/)
    refused(s, { type: 'setTurnStage', turn: 'main', id: 'chat', field: 'use', value: 'nope' }, /not a stage/)
    refused(s, { type: 'setTurnStage', turn: 'main', id: 'chat', field: 'pauses', value: ['Bad Status'] }, /lower-case/)
    refused(s, { type: 'setTurnStage', turn: 'main', id: 'chat', field: 'bogus' as never, value: 1 }, /not a field/)
  })
  it('shows what the validator says about the stage order', () => {
    const s = run([{ type: 'addLoop', name: 'chat' }, { type: 'addTurn', name: 'main' }, { type: 'setTurn', name: 'main', field: 'audit', value: true }, { type: 'addTurnStage', turn: 'main', use: 'audit' }, { type: 'moveTurnStage', turn: 'main', id: 'audit', by: -1 }], base())
    expect(validateDraft(s.draft, catalogue).issues.some((i) => i.path === 'turn.main.stages' && /audit comes before/.test(i.message))).toBe(true)
    const noMemory = run([{ type: 'addTurnStage', turn: 'main', use: 'memory' }], s)
    expect(validateDraft(noMemory.draft, catalogue).issues.some((i) => /needs the design's `memory`/.test(i.message))).toBe(true)
  })
})

describe('commands', () => {
  const withKey = () => run([{ type: 'addSetting', name: 'backend' }, { type: 'addSetting', name: 'apiKey' }, { type: 'set', path: ['settings', 'apiKey', 'secret'], value: true }], base())
  it('builds a table, providers, a first run and consent', () => {
    let s = run([{ type: 'addCommands' }, { type: 'addCommand', name: '/memory forget' }, { type: 'addProvider', id: 'acme' }], withKey())
    expect(any(s.draft).commands.table.map((r: any) => r.name)).toEqual(['/help', '/memory forget'])
    s = run([
      { type: 'setCommand', name: '/memory forget', field: 'usage', value: '/memory forget <n>' },
      { type: 'setCommand', name: '/memory forget', field: 'description', value: 'Forget one fact' },
      { type: 'setCommand', name: '/memory forget', field: 'aliases', value: ['/forget'] },
      { type: 'setCommand', name: '/memory forget', field: 'surfaces', value: 'cli-only' },
      { type: 'setCommand', name: '/memory forget', field: 'reason', value: 'The window has a button' },
      { type: 'setCommands', field: 'first_run', value: true },
      { type: 'setCommands', field: 'max_key_attempts', value: 3 },
      { type: 'setCommands', field: 'app_name', value: 'Notes' },
      { type: 'setCommands', field: 'backend_setting', value: 'backend' },
      { type: 'setCommands', field: 'consent', value: '2026-12' },
      { type: 'setProvider', id: 'acme', field: 'name', value: 'Acme AI' },
      { type: 'setProvider', id: 'acme', field: 'blurb', value: 'Cheap' },
      { type: 'setProvider', id: 'acme', field: 'key_prefix', value: 'ac-' },
      { type: 'setProvider', id: 'acme', field: 'wrong_message', value: 'Starts with ac-' },
      { type: 'setProvider', id: 'acme', field: 'steps', value: ['Sign up', 'Copy a key'] },
      { type: 'setProvider', id: 'acme', field: 'test_url', value: 'https://api.acme.test/ping' },
    ], s)
    const c = any(s.draft).commands
    expect(c.table[1]).toEqual({ name: '/memory forget', usage: '/memory forget <n>', description: 'Forget one fact', surfaces: 'cli-only', aliases: ['/forget'], reason: 'The window has a button' })
    expect(c.first_run).toMatchObject({ backend_setting: 'backend', key_setting: 'apiKey', max_key_attempts: 3, copy: { app_name: 'Notes' } })
    expect(c.consent).toEqual({ version: '2026-12' })
    expect(c.providers[0]).toMatchObject({ id: 'acme', name: 'Acme AI', key_prefix: 'ac-', steps: ['Sign up', 'Copy a key'], test: { url: 'https://api.acme.test/ping', headers: {} } })
    s = run([
      { type: 'setCommand', name: '/memory forget', field: 'surfaces', value: 'both' },
      { type: 'setCommand', name: '/memory forget', field: 'aliases', value: undefined },
      { type: 'setCommands', field: 'surfaces', value: ['cli', 'window', 'web'] },
      { type: 'setCommands', field: 'consent', value: undefined },
      { type: 'setCommands', field: 'max_key_attempts', value: undefined },
      { type: 'setProvider', id: 'acme', field: 'test_url', value: undefined },
      { type: 'removeCommand', name: '/help' },
    ], s)
    expect(any(s.draft).commands.table).toEqual([{ name: '/memory forget', usage: '/memory forget <n>', description: 'Forget one fact', surfaces: 'both' }])
    expect(any(s.draft).commands.surfaces).toEqual(['cli', 'window', 'web'])
    expect(any(s.draft).commands.consent).toBeUndefined()
    expect(any(s.draft).commands.providers[0].test).toBeUndefined()
    s = run([{ type: 'setCommands', field: 'first_run', value: undefined }, { type: 'removeProvider', id: 'acme' }], s)
    expect(any(s.draft).commands.providers).toBeUndefined()
    expect(any(s.draft).commands.first_run).toBeUndefined()
    expect(designReducer(s, { type: 'removeCommands' }).draft.commands).toBeUndefined()
  })
  it('shows the validator problems for a row on one surface without a reason', () => {
    const s = run([{ type: 'addCommands' }, { type: 'setCommand', name: '/help', field: 'surfaces', value: 'cli-only' }], withKey())
    expect(validateDraft(s.draft, catalogue).issues.some((i) => i.path === 'commands.table[0].reason')).toBe(true)
  })
  it('refuses with the same state', () => {
    const s = run([{ type: 'addCommands' }, { type: 'addProvider', id: 'acme' }, { type: 'setCommands', field: 'first_run', value: true }], withKey())
    const noFirst = run([{ type: 'addCommands' }], withKey())
    refused(initialState(), { type: 'addCommand', name: '/x' }, /no command table/)
    refused(initialState(), { type: 'setCommands', field: 'consent', value: 'v1' }, /no command table/)
    refused(initialState(), { type: 'addProvider', id: 'a' }, /no command table/)
    refused(initialState(), { type: 'removeCommands' }, /no command table/)
    refused(s, { type: 'addCommands' }, /already/)
    refused(s, { type: 'addCommand', name: 'help' }, /slash/)
    refused(s, { type: 'addCommand', name: '/Help' }, /slash/)
    refused(s, { type: 'addCommand', name: '/help' }, /in the table already/)
    refused(s, { type: 'removeCommand', name: '/ghost' }, /no command/)
    refused(s, { type: 'removeCommand', name: '/help' }, /at least one command/)
    refused(s, { type: 'setCommand', name: '/ghost', field: 'usage', value: 'x' }, /no command/)
    refused(s, { type: 'setCommand', name: '/help', field: 'usage', value: '' }, /needs its usage/)
    refused(s, { type: 'setCommand', name: '/help', field: 'description', value: ' ' }, /needs its description/)
    refused(s, { type: 'setCommand', name: '/help', field: 'aliases', value: ['help'] }, /alias/)
    refused(s, { type: 'setCommand', name: '/help', field: 'surfaces', value: 'web-only' }, /Choose both/)
    refused(s, { type: 'setCommand', name: '/help', field: 'surfaces', value: 'cli' }, /Choose both/)
    refused(s, { type: 'setCommand', name: '/help', field: 'reason', value: ' ' }, /why/)
    refused(s, { type: 'setCommand', name: '/help', field: 'bogus' as never, value: 1 }, /not a field/)
    refused(s, { type: 'setCommands', field: 'surfaces', value: [] }, /at least one surface/)
    refused(s, { type: 'setCommands', field: 'surfaces', value: ['CLI'] }, /one lower-case word/)
    refused(s, { type: 'setCommands', field: 'surfaces', value: ['cli', 'cli'] }, /twice/)
    const only = run([{ type: 'setCommand', name: '/help', field: 'surfaces', value: 'window-only' }], s)
    refused(only, { type: 'setCommands', field: 'surfaces', value: ['cli'] }, /\/help is only on a surface this would remove/)
    refused(s, { type: 'setCommands', field: 'first_run', value: true }, /already has a first run/)
    refused(noFirst, { type: 'setCommands', field: 'first_run', value: true }, /add a provider first/)
    refused(run([{ type: 'addCommands' }, { type: 'addProvider', id: 'acme' }], base()), { type: 'setCommands', field: 'first_run', value: true }, /secret: true/)
    refused(noFirst, { type: 'setCommands', field: 'app_name', value: 'x' }, /first run first/)
    refused(noFirst, { type: 'setCommands', field: 'max_key_attempts', value: 2 }, /first run first/)
    refused(noFirst, { type: 'setCommands', field: 'backend_setting', value: 'backend' }, /first run first/)
    refused(s, { type: 'setCommands', field: 'backend_setting', value: 'ghost' }, /not one of the design's settings/)
    refused(s, { type: 'setCommands', field: 'key_setting', value: 'backend' }, /secret: true/)
    refused(s, { type: 'setCommands', field: 'app_name', value: '' }, /name/)
    refused(s, { type: 'setCommands', field: 'max_key_attempts', value: 11 }, /1 to 10/)
    refused(s, { type: 'setCommands', field: 'consent', value: ' ' }, /version/)
    refused(s, { type: 'setCommands', field: 'bogus' as never, value: 1 }, /not a field/)
    refused(s, { type: 'addProvider', id: 'Bad' }, /hyphens/)
    refused(s, { type: 'addProvider', id: 'acme' }, /already a provider/)
    refused(s, { type: 'removeProvider', id: 'ghost' }, /no provider/)
    refused(s, { type: 'removeProvider', id: 'acme' }, /remove the first run/)
    refused(s, { type: 'setProvider', id: 'ghost', field: 'name', value: 'x' }, /no provider/)
    refused(s, { type: 'setProvider', id: 'acme', field: 'blurb', value: '' }, /needs its blurb/)
    refused(s, { type: 'setProvider', id: 'acme', field: 'key_prefix', value: '' }, /needs its key prefix/)
    refused(s, { type: 'setProvider', id: 'acme', field: 'steps', value: [] }, /at least one step/)
    refused(s, { type: 'setProvider', id: 'acme', field: 'test_url', value: 'http://x' }, /https/)
    refused(s, { type: 'setProvider', id: 'acme', field: 'bogus' as never, value: 1 }, /not a field/)
  })
})

describe('mail decisions', () => {
  it('adds the four, with the send setting created off', () => {
    let s = run([{ type: 'addMailDecision', name: 'send', operation: 'send' }, { type: 'addMailDecision', name: 'organise', operation: 'organise' }, { type: 'addMailDecision', name: 'junk', operation: 'junk_move' }, { type: 'addMailDecision', name: 'put_back', operation: 'restore' }], base())
    const dec = any(s.draft).decisions
    expect(dec.send).toEqual({ part: 'parts.mail_send@1', operation: 'send', needs: 'approval', port: 'inbox', send_setting: 'sendSend' })
    expect(any(s.draft).settings.sendSend).toMatchObject({ type: 'boolean', default: false })
    expect(dec.organise).toEqual({ part: 'parts.mail_change@1', operation: 'organise', needs: 'approval', port: 'inbox' })
    expect(dec.junk.operation).toBe('junk_move')
    expect(dec.put_back).toEqual({ part: 'parts.mail_change@1', operation: 'restore', needs: 'approval', of: 'organise' })
    s = run([
      { type: 'setMailDecision', name: 'send', field: 'delay_seconds', value: 30 },
      { type: 'setMailDecision', name: 'organise', field: 'ceiling', value: 50 },
      { type: 'setMailDecision', name: 'junk', field: 'irreversible', value: true },
      { type: 'setMailDecision', name: 'put_back', field: 'of', value: 'junk' },
      { type: 'addMailbox', name: 'work' },
      { type: 'setMailDecision', name: 'send', field: 'port', value: 'work' },
      { type: 'addSetting', name: 'mayShip' },
      { type: 'set', path: ['settings', 'mayShip', 'type'], value: 'boolean' },
      { type: 'setMailDecision', name: 'send', field: 'send_setting', value: 'mayShip' },
    ], s)
    expect(any(s.draft).decisions.send).toMatchObject({ delay_seconds: 30, port: 'work', send_setting: 'mayShip' })
    expect(any(s.draft).decisions.organise.ceiling).toBe(50)
    expect(any(s.draft).decisions.junk.irreversible).toBe(true)
    expect(any(s.draft).decisions.put_back.of).toBe('junk')
    s = run([{ type: 'setMailDecision', name: 'junk', field: 'irreversible', value: false }, { type: 'setMailDecision', name: 'organise', field: 'ceiling', value: undefined }], s)
    expect(any(s.draft).decisions.junk.irreversible).toBeUndefined()
    expect(any(s.draft).decisions.organise).not.toHaveProperty('ceiling')
  })
  it('reuses an off-by-default boolean setting and shows the validator problem for the missing restore', () => {
    const s = run([{ type: 'addSetting', name: 'canSend' }, { type: 'set', path: ['settings', 'canSend', 'type'], value: 'boolean' }, { type: 'addMailDecision', name: 'send', operation: 'send' }, { type: 'addMailDecision', name: 'organise', operation: 'organise' }], base())
    expect(any(s.draft).decisions.send.send_setting).toBe('canSend')
    expect(validateDraft(s.draft, catalogue).issues.some((i) => i.path === 'decisions.organise' && /nothing puts it back/.test(i.message))).toBe(true)
  })
  it('refuses with the same state', () => {
    const s = run([{ type: 'addMailDecision', name: 'send', operation: 'send' }, { type: 'addMailDecision', name: 'organise', operation: 'organise' }, { type: 'addMailDecision', name: 'put_back', operation: 'restore' }, { type: 'addDecision', name: 'move', operation: 'move' }, { type: 'addSetting', name: 'on' }, { type: 'set', path: ['settings', 'on', 'type'], value: 'boolean' }, { type: 'set', path: ['settings', 'on', 'default'], value: true }], base())
    refused(initialState(), { type: 'addMailDecision', name: 'send', operation: 'send' }, /mailbox port first/)
    refused(initialState(), { type: 'addMailDecision', name: 'back', operation: 'restore' }, /add one first/)
    refused(s, { type: 'addMailDecision', name: 'Bad', operation: 'send' }, /lower-case/)
    refused(s, { type: 'addMailDecision', name: 'send', operation: 'send' }, /already a decision/)
    refused(s, { type: 'addMailDecision', name: 'x', operation: 'move' as never }, /not a mail decision/)
    refused(s, { type: 'setMailDecision', name: 'move', field: 'port', value: 'inbox' }, /not a mail decision/)
    refused(s, { type: 'setMailDecision', name: 'ghost', field: 'port', value: 'inbox' }, /not a mail decision/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'port', value: 'ghost' }, /not a mailbox port/)
    refused(s, { type: 'setMailDecision', name: 'put_back', field: 'port', value: 'inbox' }, /not a field of a restore/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'send_setting', value: 'ghost' }, /not a setting/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'send_setting', value: 'identity' }, /not a setting/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'send_setting', value: 'on' }, /must not default to on/)
    refused(run([{ type: 'addSetting', name: 'word' }], s), { type: 'setMailDecision', name: 'send', field: 'send_setting', value: 'word' }, /boolean/)
    refused(s, { type: 'setMailDecision', name: 'organise', field: 'send_setting', value: 'on' }, /not a field of a organise/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'delay_seconds', value: 4000 }, /0 to 3600/)
    refused(s, { type: 'setMailDecision', name: 'organise', field: 'delay_seconds', value: 1 }, /not a field/)
    refused(s, { type: 'setMailDecision', name: 'organise', field: 'ceiling', value: 201 }, /1 to 200/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'ceiling', value: 5 }, /not a field/)
    refused(s, { type: 'setMailDecision', name: 'organise', field: 'irreversible', value: 'yes' }, /yes or no/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'irreversible', value: true }, /not a field/)
    refused(s, { type: 'setMailDecision', name: 'put_back', field: 'of', value: 'move' }, /not an organise or junk_move/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'of', value: 'organise' }, /not a field/)
    refused(s, { type: 'setMailDecision', name: 'send', field: 'bogus' as never, value: 1 }, /not a field/)
  })
})

describe('exports', () => {
  it('refuse every one of these sections in every framework', () => {
    const s = run([
      { type: 'addLoop', name: 'chat' }, { type: 'addMemory' }, { type: 'addPlans' }, { type: 'addGoals' }, { type: 'addTurn', name: 'main' }, { type: 'addCommands' },
    ], base())
    const checks = exportChecks(s.draft, catalogue)
    expect(checks).toHaveLength(4)
    for (const c of checks) {
      expect(c.ok).toBe(false)
      for (const section of ['loops', 'memory', 'plans', 'goals', 'turn', 'commands']) expect(c.reasons.some((r) => r.path === section && /exports do not carry/.test(r.message))).toBe(true)
    }
  })
})
