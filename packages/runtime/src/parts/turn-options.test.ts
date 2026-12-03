import { describe, expect, it } from 'vitest'
import { scriptedModel } from '../testkit/scripted-model'
import { describeSourcesRead, sourceTarget } from './reply-audit'
import { applyConstraintJudgements, buildIntentPromptFromNotes, failSafeJudgements, intentContextCounts, judgementSchema, mergeStandingConstraints, readJudgements, renderIntentContext, type IntentContextNote, type JudgementSpec } from './intent-classifier'
import { ApprovalMemory, canRememberApproval, checkAmbiguity, evaluateMessageGate, scopeOfMessage } from './turn-guard'
import { DEFAULT_COMPACTION, SUMMARY_HEADER, compactTranscript, compactTranscriptSemantic, composeSystemText, flagBlock, listBlock, messagesAboutToBeCompacted } from './turn-sequencer'

const specs: JudgementSpec[] = [
  { id: 'trivial', kind: 'flag', required: true, when: { low_risk: true } },
  { id: 'reminder', kind: 'flag', required: true },
  { id: 'bulk', kind: 'flag', when: { flag: 'reminder' } },
  { id: 'abandon', kind: 'flag', when: { plan: true } },
  { id: 'continues', kind: 'flag', optional: true, when: { plan: true, unless: 'abandon' } },
  { id: 'template', kind: 'name', required: true, choices: ['a', 'b'], when: { plan: false } },
  { id: 'multi', kind: 'flag', when: { plan: false, unless: 'template' } },
  { id: 'posture', kind: 'choice', choices: ['ask', 'tell'], fallback: 'unknown' },
  { id: 'rules', kind: 'strings', limit: 2 },
  { id: 'lasting', kind: 'indices', of: 'rules', optional: true },
  { id: 'lifted', kind: 'indices', of: 'standing_constraints' },
  { id: 'tasks', kind: 'tasks' },
]
const ctx = (over: object = {}) => ({ hasActivePlan: false, riskLevel: 'LOW', listed: { standing_constraints: 2 }, ...over })

describe('declared judgements', () => {
  it('builds the schema: a property for each, the required ones listed', () => {
    const s = judgementSchema(specs)
    expect(Object.keys(s.properties)).toEqual(specs.map((x) => x.id))
    expect(s.required).toEqual(['trivial', 'reminder', 'template'])
    expect(s.properties.template).toEqual({ type: ['string', 'null'], enum: ['a', 'b', null] })
  })

  it('reads each by its rule: a condition that does not hold gives the not-applicable value', () => {
    const answer = { trivial: true, reminder: false, bulk: true, abandon: true, continues: true, template: 'b', multi: true, posture: 'tell', rules: [' x ', '', 'y', 'z'], lasting: [2, 7], lifted: [1, 3, 1], tasks: [{ id: 'a', description: 'one', depends_on: [], riskLevel: 'LOW' }, { id: 'b', description: 'two', depends_on: ['a'], riskLevel: 'LOW' }] }
    expect(readJudgements(answer, specs, ctx())).toEqual({ trivial: true, reminder: false, bulk: false, abandon: false, template: 'b', multi: false, posture: 'tell', rules: ['x', 'y'], lasting: [2], lifted: [1], tasks: answer.tasks })
    // with a plan active and a high risk: no trivial question, no template, and a continuation does not apply to an abandoned plan
    const planned = readJudgements(answer, specs, ctx({ hasActivePlan: true, riskLevel: 'HIGH' }))
    expect(planned).toMatchObject({ trivial: false, abandon: true, template: null, multi: false })
    expect(planned).not.toHaveProperty('continues')
    expect(readJudgements({ ...answer, abandon: false }, specs, ctx({ hasActivePlan: true }))).toMatchObject({ abandon: false, continues: true })
  })

  it('a required judgement that is missing or of the wrong kind makes the answer unusable', () => {
    expect(readJudgements({ reminder: false, template: null }, specs, ctx())).toBeNull()
    expect(readJudgements({ trivial: false, reminder: 'no', template: null }, specs, ctx())).toBeNull()
    expect(readJudgements({ trivial: false, reminder: false, template: 7 }, specs, ctx())).toBeNull()
  })

  it('a bad choice is the fallback, a malformed task is dropped and one task alone is no decomposition', () => {
    const r = readJudgements({ trivial: false, reminder: false, template: null, posture: 'dance', tasks: [{ id: 'a', description: 'only', depends_on: [], riskLevel: 'LOW' }, { nope: 1 }] }, specs, ctx())
    expect(r).toMatchObject({ posture: 'unknown', tasks: null })
  })

  it('gives the careful answer for a failed classification', () => {
    expect(failSafeJudgements([...specs, { id: 'grounding', kind: 'flag', fallback: true }])).toEqual({ trivial: false, reminder: false, bulk: false, abandon: false, template: null, multi: false, posture: 'unknown', rules: [], lifted: [], tasks: null, grounding: true })
  })
})

describe('the notes the classifier is told', () => {
  const notes: IntentContextNote[] = [
    { id: 'plan', source: 'plan', active: 'A plan is running.', inactive: 'No plan.' },
    { id: 'rules', source: 'standing_constraints', lead: '\n\nRules:\n', tail: '\nLift by number.' },
    { id: 'keys', source: 'known_fact_keys', lead: '\n\nKeys:\n' },
  ]
  it('renders each in order and nothing for an empty list', () => {
    expect(renderIntentContext(notes, { hasActivePlan: false })).toEqual(['No plan.', '', ''])
    const state = { hasActivePlan: true, standingConstraints: ['no tabs', 'short'], knownFactKeys: [{ key: 'home', text: 'Lisbon' }] }
    expect(renderIntentContext(notes, state)).toEqual(['A plan is running.', '\n\nRules:\n1. no tabs\n2. short\nLift by number.', '\n\nKeys:\n- home: Lisbon'])
    expect(buildIntentPromptFromNotes('SYS', notes, state)).toBe('SYS\n\nA plan is running.\n\nRules:\n1. no tabs\n2. short\nLift by number.\n\nKeys:\n- home: Lisbon')
    expect(intentContextCounts(state)).toEqual({ standing_constraints: 2, known_fact_keys: 1 })
  })
})

describe('standing constraints', () => {
  it('merges trimmed, without repeats (a restated one moves to the end), newest last, capped', () => {
    expect(mergeStandingConstraints(['a', 'B'], [' b ', 'c', ''])).toEqual(['a', 'b', 'c'])
    expect(mergeStandingConstraints(['1', '2', '3'], ['4'], 3)).toEqual(['2', '3', '4'])
  })
  it('lifts first, then records only the lasting ones; null when nothing changed', () => {
    expect(applyConstraintJudgements(['a', 'b'], { lifted: [1], stated: ['a', 'c'], lasting: [1] })).toEqual(['b', 'a'])
    expect(applyConstraintJudgements(['a'], { stated: ['x'], lasting: [] })).toBeNull()
    expect(applyConstraintJudgements(['a'], {})).toBeNull()
    expect(applyConstraintJudgements(['a'], { stated: ['b'] })).toEqual(['a', 'b'])
  })
})

describe('the gate on a message', () => {
  it('holds an unknown or high risk and a bulk reminder request, lets the rest through', () => {
    expect(evaluateMessageGate({ riskLevel: 'UNKNOWN' }).decision).toBe('REQUIRE_APPROVAL')
    expect(evaluateMessageGate({ riskLevel: 'HIGH' }).decision).toBe('REQUIRE_APPROVAL')
    expect(evaluateMessageGate({ riskLevel: 'MEDIUM', isBulkReminderRequest: true }).decision).toBe('REQUIRE_APPROVAL')
    expect(evaluateMessageGate({ riskLevel: 'MEDIUM' }).decision).toBe('ALLOW')
    expect(evaluateMessageGate({ riskLevel: 'LOW', isBulkReminderRequest: false }).decision).toBe('ALLOW')
  })
  it('remembers the exact message at its risk, never an unknown risk or an empty message', () => {
    expect(canRememberApproval('UNKNOWN')).toBe(false)
    expect(canRememberApproval(undefined)).toBe(false)
    expect(canRememberApproval('HIGH')).toBe(true)
    expect(scopeOfMessage('HIGH', '   ')).toBeUndefined()
    const memory = new ApprovalMemory()
    memory.remember(scopeOfMessage('HIGH', 'Delete it'))
    expect(memory.covers(scopeOfMessage('HIGH', '  delete IT '))).toBe(true)
    expect(memory.covers(scopeOfMessage('MEDIUM', 'delete it'))).toBe(false)
    expect(memory.covers(undefined)).toBe(false)
    expect(memory.size).toBe(1)
    memory.clear()
    expect(memory.covers(scopeOfMessage('HIGH', 'delete it'))).toBe(false)
  })
  it('asks one question about an unclear request, and fails open', async () => {
    const model = scriptedModel([{ when: { system: 'PROMPT' }, reply: { json: { ambiguous: true, question: ' Which? ' } } }])
    expect(await checkAmbiguity({ client: model, prompt: 'PROMPT', message: 'clear it', recent: [{ role: 'user', content: 'hi' }] })).toEqual({ ambiguous: true, question: 'Which?' })
    expect(model.calls[0]!.user).toBe('Recent conversation:\nuser: hi\n\nCurrent request:\nclear it')
    const empty = scriptedModel([{ reply: { json: { ambiguous: true, question: '' } } }])
    expect(await checkAmbiguity({ client: empty, prompt: 'P', message: 'x' })).toEqual({ ambiguous: false, question: '' })
    const down = scriptedModel([{ reply: { fail: 'down' } }])
    expect(await checkAmbiguity({ client: down, prompt: 'P', message: 'x' })).toEqual({ ambiguous: false, question: '' })
  })
})

describe('the text the model is told', () => {
  it('puts the blocks together in order and leaves out an empty one', () => {
    expect(listBlock({ lead: '\nItems:\n', items: ['a', 'b', 'c'], limit: 2, tail: ']' })).toBe('\nItems:\n- b\n- c]')
    expect(listBlock({ lead: 'x', items: [] })).toBe('')
    expect(flagBlock(true, { on: 'ON', off: 'OFF' })).toBe('ON')
    expect(flagBlock(false, { on: 'ON' })).toBe('')
    expect(composeSystemText('base', ['\nfacts', '', undefined, '\nstate'])).toBe('base\nfacts\nstate')
  })
  it('names what a turn read as tool and target', () => {
    expect(sourceTarget({ path: 'a.txt' })).toBe('a.txt')
    expect(describeSourcesRead([{ tool: 'read_file', input: { path: 'a.txt' } }, { tool: 'web_search', input: { query: 'tides' } }, { tool: 'fetch_url', input: { url: 'https://x' } }])).toEqual(['read_file: a.txt', 'web_search: tides', 'fetch_url: https://x'])
  })
})

describe('what a conversation keeps between turns', () => {
  const messages = (n: number, size = 10) => Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), content: `m${i} ${'x'.repeat(size)}` }))
  it('is left as it is while short, and folded when long: a summary and the latest few whole', () => {
    expect(compactTranscript(messages(8)).compacted).toBe(false)
    expect(compactTranscript(messages(12, 2000)).compacted).toBe(true)
    const long = messages(45)
    const folded = compactTranscript(long)
    expect(folded.transcript).toHaveLength(DEFAULT_COMPACTION.keepRecent + 1)
    expect(folded.transcript[0]!.content.startsWith(SUMMARY_HEADER)).toBe(true)
    expect(folded.transcript.slice(1)).toEqual(long.slice(-DEFAULT_COMPACTION.keepRecent))
    expect(messagesAboutToBeCompacted(long)).toEqual(long.slice(0, -DEFAULT_COMPACTION.keepRecent))
    expect(messagesAboutToBeCompacted(messages(5))).toBeNull()
  })
  it('carries an earlier summary over whole, and bounds the summary', () => {
    const again = compactTranscript([...compactTranscript(messages(45)).transcript, ...messages(40)])
    expect(again.transcript[0]!.content.split('\n')).toEqual(expect.arrayContaining(['user: m0 xxxxxxxxxx', 'assistant: m1 xxxxxxxxxx']))
    const bounded = compactTranscript(messages(300, 300), { ...DEFAULT_COMPACTION, maxSummaryChars: 500 })
    expect(bounded.transcript[0]!.content.length).toBeLessThanOrEqual(500 + SUMMARY_HEADER.length + 1)
  })
  it('uses the summarizer, and the free fold when it answers nothing or throws', async () => {
    const long = messages(45)
    expect((await compactTranscriptSemantic(long, async () => 'the gist')).transcript[0]!.content).toBe(`${SUMMARY_HEADER}\nthe gist`)
    expect((await compactTranscriptSemantic(long, async () => null)).transcript).toEqual(compactTranscript(long).transcript)
    expect((await compactTranscriptSemantic(long, async () => { throw new Error('down') })).transcript).toEqual(compactTranscript(long).transcript)
    expect((await compactTranscriptSemantic(messages(4), async () => 'x')).compacted).toBe(false)
  })
})
