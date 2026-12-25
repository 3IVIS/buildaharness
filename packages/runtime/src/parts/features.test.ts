import { createFeatures, featureBudget, featureMode, featureOn, parseFeatureValue, resolveFeatures, type FeatureDef } from './features'
import { createMemorySettingsStore } from './settings-store'

// Real Aielia flags: plan mode (legacy | gated, default legacy), a layer switch the operator may pin, a layer that follows another.
const DEFS: FeatureDef[] = [
  { id: 'plan-mode', description: 'How durable plans run.', kind: 'mode', choices: ['legacy', 'gated'], default: 'legacy', who: 'user', caution: 'Gated plans run several steps in a row.' },
  { id: 'semantic-compaction', description: 'Summarise long conversations.', kind: 'switch', default: true, who: 'user', env: 'AUDIT_SEMANTIC_COMPACTION' },
  { id: 'hypotheses', description: 'Keep hypotheses.', kind: 'switch', who: 'user', env: 'AUDIT_HYPOTHESES' },
  { id: 'reviewer-revision', description: 'Reviewer findings act.', kind: 'switch', who: 'user', requires: ['hypotheses'] },
  { id: 'memory-write-gate', description: 'Gate memory writes.', kind: 'switch', who: 'operator', env: 'AUDIT_MEMORY_WRITE_GATE' },
  { id: 'approval-staging', description: 'Writes wait for approval.', kind: 'switch', default: true, locked: true, who: 'operator' },
  { id: 'max-steps', description: 'Steps per plan.', kind: 'budget', min: 1, max: 20, default: 8, integer: true, who: 'user', env: 'AUDIT_MAX_STEPS' },
]

const state = (id: string, persisted: Record<string, unknown> = {}, env: Record<string, string | undefined> = {}) => resolveFeatures(DEFS, persisted, env).find((s) => s.id === id)!

describe('resolveFeatures', () => {
  it('uses the default, then the user\'s choice, then the operator\'s pin', () => {
    expect(state('plan-mode')).toEqual({ id: 'plan-mode', value: 'legacy', source: 'default', locked: false })
    expect(state('plan-mode', { 'plan-mode': 'gated' })).toMatchObject({ value: 'gated', source: 'user' })
    expect(state('semantic-compaction', { 'semantic-compaction': true }, { AUDIT_SEMANTIC_COMPACTION: '0' })).toMatchObject({ value: false, source: 'pinned' })
    expect(state('max-steps', { 'max-steps': 5 }, { AUDIT_MAX_STEPS: '12' })).toMatchObject({ value: 12, source: 'pinned' })
  })

  it('has a switch off unless its default says on', () => {
    expect(state('hypotheses')).toMatchObject({ value: false, source: 'default' })
    expect(state('semantic-compaction')).toMatchObject({ value: true, source: 'default' })
  })

  it('never lets a value that is not clearly on switch something on: a pin that is neither on nor off is off, and says so', () => {
    const s = state('hypotheses', {}, { AUDIT_HYPOTHESES: 'yes please' })
    expect(s).toMatchObject({ value: false, source: 'pinned' })
    expect(s.reason).toContain('AUDIT_HYPOTHESES')
    expect(state('hypotheses', {}, { AUDIT_HYPOTHESES: 'true' }).value).toBe(true)
    expect(state('hypotheses', {}, { AUDIT_HYPOTHESES: 'on' }).value).toBe(true)
    expect(state('hypotheses', {}, { AUDIT_HYPOTHESES: '' })).toMatchObject({ value: false, source: 'default' })
  })

  it('ignores a pin of a mode or budget it cannot read, and says so, and falls back to the user\'s choice', () => {
    const s = state('max-steps', { 'max-steps': 5 }, { AUDIT_MAX_STEPS: '500' })
    expect(s).toMatchObject({ value: 5, source: 'user' })
    expect(s.reason).toContain('AUDIT_MAX_STEPS')
  })

  it('ignores a stored value that is the wrong type, not a choice, out of range, or for a feature only the operator may change', () => {
    expect(state('plan-mode', { 'plan-mode': 'wild' })).toMatchObject({ value: 'legacy', source: 'default' })
    expect(state('hypotheses', { hypotheses: 'yes' })).toMatchObject({ value: false, source: 'default' })
    expect(state('max-steps', { 'max-steps': 99 })).toMatchObject({ value: 8, source: 'default' })
    expect(state('max-steps', { 'max-steps': 2.5 })).toMatchObject({ value: 8, source: 'default' })
    expect(state('memory-write-gate', { 'memory-write-gate': true })).toMatchObject({ value: false, source: 'default' })
  })

  it('keeps a locked feature at its default whatever is stored or pinned', () => {
    expect(state('approval-staging', { 'approval-staging': false }, { AUDIT_APPROVAL: '0' })).toMatchObject({ value: true, source: 'default', locked: true })
  })

  it('reads an operator feature only from its pin', () => {
    expect(state('memory-write-gate', {}, { AUDIT_MEMORY_WRITE_GATE: '1' })).toMatchObject({ value: true, source: 'pinned' })
  })

  it('reads a feature as off, with the reason, while what it requires is off', () => {
    const s = state('reviewer-revision', { 'reviewer-revision': true })
    expect(s).toMatchObject({ value: false })
    expect(s.reason).toContain('hypotheses')
    expect(state('reviewer-revision', { 'reviewer-revision': true, hypotheses: true })).toMatchObject({ value: true, source: 'user' })
    // pinning what it needs is enough
    expect(state('reviewer-revision', { 'reviewer-revision': true }, { AUDIT_HYPOTHESES: '1' }).value).toBe(true)
  })

  it('reads values by id', () => {
    const states = resolveFeatures(DEFS, { 'plan-mode': 'gated' }, {})
    expect(featureMode(states, 'plan-mode')).toBe('gated')
    expect(() => featureOn(states, 'plan-mode')).toThrow(/not a switch/)
    expect(featureOn(states, 'hypotheses')).toBe(false)
    expect(featureBudget(states, 'max-steps')).toBe(8)
    expect(() => featureOn(states, 'nope')).toThrow(/nope/)
    expect(() => featureMode(states, 'hypotheses')).toThrow(/not a mode/)
  })
})

describe('parseFeatureValue', () => {
  const def = (id: string) => DEFS.find((d) => d.id === id)!
  it('reads words for a switch, a choice for a mode, a number for a budget, and says what is wrong', () => {
    expect(parseFeatureValue(def('hypotheses'), 'on')).toEqual({ ok: true, value: true })
    expect(parseFeatureValue(def('hypotheses'), 'false')).toEqual({ ok: true, value: false })
    expect(parseFeatureValue(def('hypotheses'), 'maybe')).toMatchObject({ ok: false })
    expect(parseFeatureValue(def('plan-mode'), 'gated')).toEqual({ ok: true, value: 'gated' })
    expect(parseFeatureValue(def('plan-mode'), 'x')).toMatchObject({ ok: false, reason: expect.stringContaining('legacy') })
    expect(parseFeatureValue(def('max-steps'), '10')).toEqual({ ok: true, value: 10 })
    expect(parseFeatureValue(def('max-steps'), '0')).toMatchObject({ ok: false, reason: expect.stringContaining('between 1 and 20') })
    expect(parseFeatureValue(def('max-steps'), '2.5')).toMatchObject({ ok: false, reason: expect.stringContaining('whole') })
    expect(parseFeatureValue(def('max-steps'), 'ten')).toMatchObject({ ok: false })
  })
})

describe('createFeatures', () => {
  const make = (env: Record<string, string | undefined> = {}) => {
    const store = createMemorySettingsStore()
    return { store, features: createFeatures({ defs: DEFS, store, env }) }
  }

  it('saves a user\'s choice through the store and reads it back, from a new object over the same store', async () => {
    const { store, features } = make()
    expect(await features.set('plan-mode', 'gated')).toMatchObject({ ok: true, state: { value: 'gated', source: 'user' } })
    expect(await features.mode('plan-mode')).toBe('gated')
    const again = createFeatures({ defs: DEFS, store, env: {} })
    expect(await again.get('plan-mode')).toMatchObject({ value: 'gated', source: 'user' })
    expect(await again.on('hypotheses')).toBe(false)
  })

  it('refuses, with a reason, what cannot be changed: unknown, locked, operator, pinned', async () => {
    const { store, features } = make({ AUDIT_SEMANTIC_COMPACTION: '1' })
    const unknown = await features.set('nope', true)
    expect(unknown).toMatchObject({ ok: false, reason: expect.stringContaining('nope') })
    expect(await features.set('approval-staging', false)).toMatchObject({ ok: false, reason: expect.stringContaining('locked') })
    expect(await features.set('memory-write-gate', true)).toMatchObject({ ok: false, reason: expect.stringContaining('AUDIT_MEMORY_WRITE_GATE') })
    expect(await features.set('semantic-compaction', false)).toMatchObject({ ok: false, reason: expect.stringContaining('AUDIT_SEMANTIC_COMPACTION') })
    expect(await store.getSetting('features')).toBeUndefined()
  })

  it('refuses to turn on what needs a feature that is off, and allows it once that is on', async () => {
    const { features } = make()
    expect(await features.set('reviewer-revision', true)).toMatchObject({ ok: false, reason: expect.stringContaining('hypotheses') })
    expect(await features.on('reviewer-revision')).toBe(false)
    await features.set('hypotheses', true)
    expect(await features.set('reviewer-revision', true)).toMatchObject({ ok: true })
    expect(await features.on('reviewer-revision')).toBe(true)
  })

  it('lets a feature be turned off, and says which others now read as off', async () => {
    const { features } = make()
    await features.set('hypotheses', true)
    await features.set('reviewer-revision', true)
    const off = await features.set('hypotheses', false)
    expect(off).toMatchObject({ ok: true, notes: [expect.stringContaining('reviewer-revision')] })
    expect(await features.on('reviewer-revision')).toBe(false)
  })

  it('refuses a value that is not valid for the kind, with the reason', async () => {
    const { features } = make()
    expect(await features.set('plan-mode', 'wild')).toMatchObject({ ok: false, reason: expect.stringContaining('gated') })
    expect(await features.set('max-steps', 50)).toMatchObject({ ok: false })
    expect(await features.set('max-steps', '7')).toMatchObject({ ok: true, state: { value: 7 } })
    expect(await features.set('hypotheses', 'on')).toMatchObject({ ok: true, state: { value: true } })
  })

  it('resets one feature or all of them to their defaults', async () => {
    const { store, features } = make()
    await features.set('plan-mode', 'gated')
    await features.set('hypotheses', true)
    expect(await features.reset('plan-mode')).toEqual({ ok: true, cleared: ['plan-mode'] })
    expect(await features.mode('plan-mode')).toBe('legacy')
    expect(await features.on('hypotheses')).toBe(true)
    expect(await features.reset()).toEqual({ ok: true, cleared: ['hypotheses'] })
    expect(await store.getSetting('features')).toEqual({})
    expect(await features.reset('nope')).toMatchObject({ ok: false })
  })

  it('lists every feature for a settings screen: source, caution, who may change it, and why not', async () => {
    const { features } = make({ AUDIT_SEMANTIC_COMPACTION: '0' })
    await features.set('plan-mode', 'gated')
    const rows = await features.settings()
    expect(rows.map((r) => r.id)).toEqual(DEFS.map((d) => d.id))
    const row = (id: string) => rows.find((r) => r.id === id)!
    expect(row('plan-mode')).toMatchObject({ value: 'gated', source: 'user', default: 'legacy', choices: ['legacy', 'gated'], caution: 'Gated plans run several steps in a row.', changeable: true })
    expect(row('semantic-compaction')).toMatchObject({ value: false, source: 'pinned', changeable: false, env: 'AUDIT_SEMANTIC_COMPACTION' })
    expect(row('semantic-compaction').why).toContain('AUDIT_SEMANTIC_COMPACTION')
    expect(row('approval-staging')).toMatchObject({ locked: true, changeable: false })
    expect(row('memory-write-gate')).toMatchObject({ changeable: false, who: 'operator' })
    expect(row('reviewer-revision')).toMatchObject({ changeable: false, requires: ['hypotheses'] })
    expect(row('reviewer-revision').why).toContain('hypotheses')
    expect(row('max-steps')).toMatchObject({ min: 1, max: 20 })
  })

  it('never turns on from a store value alone when the store throws: the error is the caller\'s', async () => {
    const store = { getSetting: async () => { throw new Error('disk gone') }, setSetting: async () => {} }
    const features = createFeatures({ defs: DEFS, store, env: {} })
    await expect(features.on('hypotheses')).rejects.toThrow('disk gone')
  })

  it('refuses definitions that make no sense, when it is built', () => {
    expect(() => createFeatures({ defs: [DEFS[1]!, DEFS[1]!], store: createMemorySettingsStore() })).toThrow(/twice/)
    expect(() => createFeatures({ defs: [{ id: 'a', description: '', kind: 'switch', who: 'user', requires: ['b'] }], store: createMemorySettingsStore() })).toThrow(/"b"/)
    expect(() => createFeatures({ defs: [{ id: 'a', description: '', kind: 'switch', who: 'user', requires: ['b'] }, { id: 'b', description: '', kind: 'switch', who: 'user', requires: ['a'] }], store: createMemorySettingsStore() })).toThrow(/circle/)
  })

  it('a budget with a lower limit that is not allowed and no upper limit: any positive number', () => {
    const cap: FeatureDef = { id: 'cap', description: 'cap', kind: 'budget', default: 0, min: 0, minExclusive: true, who: 'user' }
    expect(parseFeatureValue(cap, '0')).toMatchObject({ ok: false, reason: '"cap" is above 0, not 0.' })
    expect(parseFeatureValue(cap, '0.0001')).toEqual({ ok: true, value: 0.0001 })
    expect(parseFeatureValue(cap, '5000000')).toEqual({ ok: true, value: 5000000 })
    expect(parseFeatureValue({ ...cap, minExclusive: false, min: 2 }, '1')).toMatchObject({ reason: '"cap" is at least 2, not 1.' })
  })

  it('a switch with badPin default reads as its default, with a reason, when its pin is neither on nor off', () => {
    const def: FeatureDef = { id: 'sup', description: 'x', kind: 'switch', default: true, who: 'user', env: 'SUP', badPin: 'default' }
    expect(resolveFeatures([def], {}, { SUP: 'maybe' })[0]).toMatchObject({ value: true, source: 'default', reason: 'SUP="maybe" is not on or off; the default is used.' })
    expect(resolveFeatures([def], {}, { SUP: 'off' })[0]).toMatchObject({ value: false, source: 'pinned' })
    expect(resolveFeatures([{ ...def, badPin: undefined }], {}, { SUP: 'maybe' })[0]).toMatchObject({ value: false, source: 'pinned' })
  })
})

describe('the switch words are the ones every switch reads', () => {
  it.each([['enabled', true], ['disabled', false]] as const)('takes %j', (word, value) => {
    expect(parseFeatureValue({ id: 'x', kind: 'switch' } as unknown as FeatureDef, word)).toEqual({ ok: true, value })
  })
})
