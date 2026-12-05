// Differential gate for memory layers 2 and 3 (episodic digest, recall tool, cross-turn reviewer). The snapshots in
// __snapshots__/memory-episodic-differential.test.ts.snap were taken from the code BEFORE the generic half moved into the
// shared parts (packages/runtime/src/parts/fact-memory-digest.ts and fact-memory-reviewer.ts); the same scenarios run
// against the app's wrappers afterwards and must produce the same stored records, model requests, rendered outputs and
// tool results. Fixed clock and ids; a scripted model.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore, type ChatMessage, type ILLMClient } from '@buildaharness/runtime'
import { InMemoryExperienceStore } from '@buildaharness/harness'
import {
  DigestStore, callDigest, writeDigest, conversationDigestId, endConversation, episodicDigestEnabled, episodicRetentionDays,
  EPISODIC_INDEX_KEY, DEFAULT_RETENTION_DAYS, DIGEST_SYSTEM_MARKER, type SessionDigest,
} from './episodic-digest.js'
import { executeRecallTool, recallToolEnabled, recallPointerBlock, storeDigestReader, InMemoryDigestReader, RECALL_MEMORY_TOOL, RECALL_TOOLS, RECALL_INDEX_LIMIT, RECALL_POINTER_LINE } from './recall-tool.js'
import { MemoryReviewer, ReviewTrigger, memoryReviewerEnabled, memoryReviewerVerifyEnabled, memoryReviewerEvery, buildUserDigest, proposeMemoryOps, verifyMemoryOps, MAX_REVIEW_OPS, DEFAULT_REVIEW_EVERY, type ReviewerInput, type ReviewOp } from './memory-reviewer.js'
import { MemoryService, DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, RETIRED_FACTS_KEY, AUDIT_LOG_KEY } from './memory-service.js'
import type { MemoryWriteMode } from './memory-governance.js'

const NOW = '2026-04-10T12:00:00.000Z'
const ENV = ['AUDIT_EPISODIC_DIGEST', 'AUDIT_EPISODIC_RETENTION_DAYS', 'AUDIT_RECALL_TOOL', 'AUDIT_MEMORY_REVIEWER', 'AUDIT_MEMORY_REVIEWER_VERIFY', 'AUDIT_MEMORY_REVIEWER_EVERY', 'AUDIT_MEMORY_WRITE_GATE', 'AUDIT_MEMORY_AUDIT_LOG']
beforeEach(() => {
  for (const k of ENV) delete process.env[k]
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  vi.spyOn(Math, 'random').mockReturnValue(0.123456789)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); for (const k of ENV) delete process.env[k] })

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v === undefined ? null : v))

/** A client that records every structured request (system, user payload, schema) and answers from `answer`. */
function recorder(answer: (system: string, n: number) => string | 'throw') {
  const requests: unknown[] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[], tools: unknown, options: Record<string, unknown> | undefined) {
      const system = messages.find((m) => m.role === 'system')?.content ?? ''
      requests.push({ system, user: messages.find((m) => m.role === 'user')?.content, roles: messages.map((m) => m.role), tools, options })
      const a = answer(system, requests.length)
      if (a === 'throw') throw new Error('model down')
      return { content: a }
    },
  }
  return { llm: llm as unknown as ILLMClient, requests }
}

const BODY = { oneLine: 'Planned the Lisbon trip', objective: 'Book travel', done: ['picked dates'], decisions: ['train over flight'], openItems: ['hotel unbooked'], nextStep: 'Book the hotel' }
const dj = (over: Record<string, unknown> = {}) => JSON.stringify({ digest: BODY, containsSecret: false, looksLikeInstruction: false, ...over })
const MSGS: ChatMessage[] = [{ role: 'user', content: 'Help me plan a Lisbon trip' }, { role: 'assistant', content: 'Sure, when?' }, { role: 'user', content: 'In May' }]
const IN = { messages: MSGS, extractFacts: false, digestId: 's:c1', sessionId: 's' }

describe('layer 2 differential: digest call', () => {
  const cases: Record<string, { answer: string | 'throw'; input?: Partial<typeof IN> & { prior?: SessionDigest } }> = {
    clean: { answer: dj() },
    'with prior digest': { answer: dj(), input: { prior: { sessionId: 's:c1', createdAt: NOW, ...BODY } } },
    'secret redacted': { answer: dj({ containsSecret: true, redactedDigest: { ...BODY, oneLine: 'Planned a trip, key removed' } }) },
    'secret without redaction drops': { answer: dj({ containsSecret: true }) },
    'instruction flagged': { answer: dj({ looksLikeInstruction: true }) },
    'missing judgement fails closed': { answer: JSON.stringify({ digest: BODY }) },
    'empty body': { answer: dj({ digest: { oneLine: '', objective: '', done: [], decisions: [], openItems: [], nextStep: '' } }) },
    'garbage': { answer: 'not json' },
    'model throws': { answer: 'throw' },
    'fields clipped and capped': { answer: dj({ digest: { ...BODY, oneLine: ` ${'x'.repeat(700)} `, done: Array.from({ length: 15 }, (_, i) => `d${i}`).concat(['', '  ']), decisions: 'no' } }) },
    'flush facts': {
      input: { extractFacts: true },
      answer: dj({
        facts: [
          { text: ' likes tea ', category: 'preference', confidence: 'high', durable: true, containsSecret: false, looksLikeInstruction: false, evidence: 'I like tea' },
          { text: 'not durable', durable: false }, { text: '', durable: true }, 'junk', null,
          { text: 'odd category', category: 'weird', confidence: 'low', durable: true, containsSecret: 'yes', redactedText: 'r' },
        ],
      }),
    },
    'facts ignored when not requested': { answer: dj({ facts: [{ text: 'x', durable: true }] }) },
  }
  for (const [name, c] of Object.entries(cases)) {
    it(name, async () => {
      const { llm, requests } = recorder(() => c.answer)
      const usage: unknown[] = []
      const result = await callDigest(llm, { ...IN, ...c.input }, 'm-1', (u) => usage.push(u))
      expect(wire({ result, requests, usage })).toMatchSnapshot()
    })
  }

  it('bounds the transcript, newest messages win', async () => {
    const { llm, requests } = recorder(() => dj())
    const many: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:${'y'.repeat(3000)}` }))
    const r = await callDigest(llm, { ...IN, messages: many }, undefined)
    const payload = JSON.parse((requests[0] as { user: string }).user) as { messages: { content: string }[] }
    expect(wire({ ok: r !== null, kept: payload.messages.length, first: payload.messages[0].content.slice(0, 4), lens: payload.messages.map((m) => m.content.length).slice(0, 3) })).toMatchSnapshot()
  })
  it('no messages is null without a call', async () => {
    const { llm, requests } = recorder(() => dj())
    expect(await callDigest(llm, { ...IN, messages: [] })).toBeNull()
    expect(requests).toHaveLength(0)
  })
})

describe('layer 2 differential: stored records', () => {
  it('writeDigest: rolling digest, conversation id, index, end of conversation', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'dg-diff' })
    const { llm, requests } = recorder(() => dj())
    const out: Record<string, unknown> = {}
    out.empty = await writeDigest(memory, llm, { sessionId: 's', messages: [], extractFacts: false })
    out.first = await writeDigest(memory, llm, { sessionId: 's', messages: MSGS, extractFacts: true })
    vi.setSystemTime(new Date('2026-04-11T00:00:00.000Z'))
    out.second = await writeDigest(memory, llm, { sessionId: 's', messages: MSGS, extractFacts: false })
    out.convKey = await memory.get('episodic-conv:s')
    await endConversation(memory, 's')
    out.afterEnd = (await memory.get('episodic-conv:s')) ?? null
    out.third = await writeDigest(memory, llm, { sessionId: 's', messages: MSGS, extractFacts: false })
    out.flagged = await (async () => { const r = recorder(() => dj({ looksLikeInstruction: true })); return writeDigest(memory, r.llm, { sessionId: 'f', messages: MSGS, extractFacts: false }) })()
    const failing = recorder(() => 'throw')
    out.failed = await writeDigest(memory, failing.llm, { sessionId: 'g', messages: MSGS, extractFacts: false })
    out.index = await memory.get(EPISODIC_INDEX_KEY)
    out.digestId = await conversationDigestId(memory, 'z')
    out.requests = requests
    expect(wire(out)).toMatchSnapshot()
  })

  it('store: list order and limit, retention, prune, forget, export', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'dg-store' })
    const store = new DigestStore(memory)
    const mk = (id: string, createdAt: string): SessionDigest => ({ sessionId: id, createdAt, ...BODY })
    const out: Record<string, unknown> = {}
    await store.put(mk('a', '2026-04-01T00:00:00.000Z'))
    await store.put(mk('b', '2026-04-05T00:00:00.000Z'))
    await store.put(mk('old', '2025-12-01T00:00:00.000Z'))
    await store.put(mk('a', '2026-04-08T00:00:00.000Z'))
    out.afterPuts = { index: await memory.get(EPISODIC_INDEX_KEY), old: (await memory.get('episodic:old')) ?? null }
    out.list = (await store.listDigests()).map((d) => d.sessionId)
    out.list1 = (await store.listDigests(1)).map((d) => d.sessionId)
    out.list0 = (await store.listDigests(0)).length
    out.getA = (await store.getDigest('a'))?.createdAt
    out.getMissing = (await store.getDigest('nope')) ?? null
    process.env.AUDIT_EPISODIC_RETENTION_DAYS = '3'
    out.shortRetention = (await store.listDigests()).map((d) => d.sessionId)
    out.shortGet = (await store.getDigest('b')) ?? null
    out.pruned = await store.pruneExpired()
    out.afterPrune = await memory.get(EPISODIC_INDEX_KEY)
    delete process.env.AUDIT_EPISODIC_RETENTION_DAYS
    out.export = (await store.exportAll()).map((d) => d.sessionId)
    out.forgetOne = await store.forget('a')
    out.forgetAll = await store.forget()
    out.finalIndex = await memory.get(EPISODIC_INDEX_KEY)
    expect(wire(out)).toMatchSnapshot()
  })

  it('flags', () => {
    const e = (k: string, v?: string) => ({ [k]: v })
    expect(wire({
      digest: [undefined, '', '0', 'off', 'No', 'disabled', '1', 'x'].map((v) => episodicDigestEnabled(e('AUDIT_EPISODIC_DIGEST', v))),
      retention: [undefined, '0', '-1', 'abc', '7', '2.5'].map((v) => episodicRetentionDays(e('AUDIT_EPISODIC_RETENTION_DAYS', v))),
      defaults: { days: DEFAULT_RETENTION_DAYS, marker: DIGEST_SYSTEM_MARKER },
      recall: [undefined, '', '1', 'true', 'ON', 'yes', 'enabled', '0', 'maybe'].map((v) => recallToolEnabled(e('AUDIT_RECALL_TOOL', v))),
      reviewer: [undefined, '1', 'on', '0', 'yes'].map((v) => memoryReviewerEnabled(e('AUDIT_MEMORY_REVIEWER', v))),
      verify: [undefined, '', '0', 'off', '1'].map((v) => memoryReviewerVerifyEnabled(e('AUDIT_MEMORY_REVIEWER_VERIFY', v))),
      every: [undefined, '0', '2', '2.5', 'x', '12'].map((v) => memoryReviewerEvery(e('AUDIT_MEMORY_REVIEWER_EVERY', v))),
      consts: { DEFAULT_REVIEW_EVERY, MAX_REVIEW_OPS, RECALL_INDEX_LIMIT },
    })).toMatchSnapshot()
  })
})

describe('layer 2 differential: recall tool', () => {
  const dg = (id: string, createdAt: string, extra: Partial<SessionDigest> = {}): SessionDigest => ({ sessionId: id, createdAt, ...BODY, ...extra })
  it('tool definition', () => { expect(wire({ RECALL_MEMORY_TOOL, RECALL_TOOLS, RECALL_POINTER_LINE })).toMatchSnapshot() })
  it('results', async () => {
    const reader = new InMemoryDigestReader([dg('s1', '2026-04-01T10:00:00Z'), dg('s2', '2026-04-02T10:00:00Z', { flagged: true }), dg('s3', '2026-04-03T10:00:00Z', { done: [], decisions: [], openItems: [] })])
    const many = new InMemoryDigestReader(Array.from({ length: 25 }, (_, i) => dg(`m${i}`, `2026-03-${String(i + 1).padStart(2, '0')}T00:00:00Z`)))
    const boom = { list: async () => { throw new Error('disk') }, get: async () => { throw 'str' } }
    expect(wire({
      index: await executeRecallTool(reader, {}),
      blankId: await executeRecallTool(reader, { id: '   ' }),
      nonStringId: await executeRecallTool(reader, { id: 5 }),
      open: await executeRecallTool(reader, { id: 's1' }),
      openFlagged: await executeRecallTool(reader, { id: ' s2 ' }),
      openEmptyLists: await executeRecallTool(reader, { id: 's3' }),
      missing: await executeRecallTool(reader, { id: 'zz' }),
      empty: await executeRecallTool(new InMemoryDigestReader([]), {}),
      capped: (await executeRecallTool(many, {})).split('\n').length,
      listThrows: await executeRecallTool(boom, {}),
      getThrows: await executeRecallTool(boom, { id: 'a' }),
    })).toMatchSnapshot()
  })
  it('store reader and pointer', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'dg-recall' })
    const store = new DigestStore(memory)
    const reader = storeDigestReader(store)
    const none = await recallPointerBlock(reader)
    process.env.AUDIT_RECALL_TOOL = '1'
    const noDigests = await recallPointerBlock(reader)
    await store.put(dg('s1', '2026-04-01T10:00:00.000Z'))
    const withDigest = await recallPointerBlock(reader)
    const undef = await recallPointerBlock(undefined)
    const thrown = await recallPointerBlock({ list: async () => { throw new Error('x') } })
    const viaStore = await executeRecallTool(reader, {})
    delete process.env.AUDIT_RECALL_TOOL
    const flagOff = await recallPointerBlock(reader)
    expect(wire({ none, noDigests, withDigest, undef, thrown, viaStore, flagOff })).toMatchSnapshot()
  })
})

// ------------------------------------------------------------------ layer 3

const CONV: ChatMessage[] = [
  { role: 'user', content: 'Summarise the Q3 report.' }, { role: 'assistant', content: 'Long prose...' },
  { role: 'user', content: 'Too long. Bullets please. <MEM>block</MEM>' }, { role: 'assistant', content: 'Bullets, long.' },
  { role: 'user', content: 'Still too wordy, short bullets.' },
]
const FACTS = [{ id: 0, text: 'uses vim', source: 'model_inferred' }, { id: 1, text: 'lives in Berlin', source: 'user_asserted' }]
const RIN: ReviewerInput = { transcript: CONV, injectedBlock: '<MEM>block</MEM>', existingFacts: FACTS, digests: ['d1'] }
const UPSERT = { kind: 'upsert', key: 'reply_format', text: 'Prefers short bullets', evidence: 'Too long. Bullets please.', scope: 'general', category: 'preference', containsSecret: false, looksLikeInstruction: false }
const RETIRE = { kind: 'retire', targetId: 0, evidence: 'I use emacs now' }

describe('layer 3 differential: reviewer calls', () => {
  const opsCases: Record<string, unknown> = {
    upsert: [UPSERT], retire: [RETIRE], 'noop only': [{ kind: 'noop' }],
    'sanitised': [{ kind: 'upsert', text: 'no evidence' }, { kind: 'upsert', text: '  ', evidence: 'e' }, { kind: 'retire', targetId: 1.5, evidence: 'e' }, { kind: 'bogus', evidence: 'e' }, 'junk', null,
      { kind: 'upsert', text: ' t ', evidence: ' e ', key: '  ', category: 5, containsSecret: true, redactedText: 'r', looksLikeInstruction: false },
      { kind: 'upsert', text: 'partial judgement', evidence: 'e', containsSecret: true }],
    'capped at five': Array.from({ length: 8 }, (_, i) => ({ ...UPSERT, text: `t${i}` })),
    'not an array': 'x', empty: [],
  }
  for (const [name, ops] of Object.entries(opsCases)) {
    it(`propose: ${name}`, async () => {
      const { llm, requests } = recorder(() => JSON.stringify({ ops }))
      const usage: unknown[] = []
      const r = await proposeMemoryOps(RIN, llm, 'm-2', (u) => usage.push(u))
      expect(wire({ r, requests, usage })).toMatchSnapshot()
    })
  }
  it('propose: throw, garbage, no user messages', async () => {
    const a = recorder(() => 'throw'); const b = recorder(() => 'garbage')
    const c = recorder(() => JSON.stringify({ ops: [UPSERT] }))
    expect(wire({
      thrown: await proposeMemoryOps(RIN, a.llm), garbage: await proposeMemoryOps(RIN, b.llm),
      noUser: await proposeMemoryOps({ ...RIN, transcript: [{ role: 'assistant', content: 'hi' }] }, c.llm), noUserRequests: c.requests.length,
      noAssistant: await proposeMemoryOps({ ...RIN, transcript: [{ role: 'user', content: 'hi' }], digests: undefined }, c.llm), requests: c.requests,
    })).toMatchSnapshot()
  })
  it('buildUserDigest', () => {
    const long: ChatMessage[] = Array.from({ length: 14 }, (_, i) => ({ role: 'user', content: `u${i} ${'z'.repeat(400)}` }))
    const huge: ChatMessage[] = Array.from({ length: 12 }, (_, i) => ({ role: 'user', content: `h${i} ${'q'.repeat(5000)}` }))
    expect(wire({
      stripped: buildUserDigest(CONV, '<MEM>block</MEM>'), long: buildUserDigest(long, '').map((t) => t.length), huge: buildUserDigest(huge, '').map((t) => t.slice(0, 3)),
      blanks: buildUserDigest([{ role: 'user', content: ' <MEM>block</MEM> ' }], '<MEM>block</MEM>'),
    })).toMatchSnapshot()
  })
  const V = (over: Record<string, unknown> = {}) => ({ index: 0, supported: true, scopeFits: true, generalisesOneOff: false, ...over })
  const verdictCases: Record<string, unknown> = {
    supported: [V(), V({ index: 1 })], 'scope misfit': [V({ scopeFits: false, reason: 'too broad' }), V({ index: 1, generalisesOneOff: true })],
    'unsupported no reason': [V({ supported: false }), V({ index: 1, supported: false, reason: 5 })], 'missing verdict': [V()], 'incomplete verdict': [{ index: 0, supported: true }, V({ index: 1 })],
  }
  for (const [name, verdicts] of Object.entries(verdictCases)) {
    it(`verify: ${name}`, async () => {
      const { llm, requests } = recorder(() => JSON.stringify({ verdicts }))
      const r = await verifyMemoryOps([UPSERT, RETIRE] as ReviewOp[], RIN, llm, 'm-3')
      expect(wire({ r, requests })).toMatchSnapshot()
    })
  }
  it('verify: throw, garbage, empty', async () => {
    const a = recorder(() => 'throw'); const b = recorder(() => 'garbage'); const c = recorder(() => '{}')
    expect(wire({
      thrown: await verifyMemoryOps([UPSERT] as ReviewOp[], RIN, a.llm), garbage: await verifyMemoryOps([UPSERT] as ReviewOp[], RIN, b.llm),
      noVerdictKey: await verifyMemoryOps([UPSERT] as ReviewOp[], RIN, c.llm), empty: await verifyMemoryOps([], RIN, c.llm), emptyCalls: c.requests.length,
    })).toMatchSnapshot()
  })
  it('ReviewTrigger sequence', () => {
    const t = new ReviewTrigger(() => 3)
    const seq: unknown[] = []
    for (const w of [false, false, false, false, true, false, false, false]) seq.push(t.noteTurn('s', w), t.count('s'))
    seq.push(t.noteTurn('other', false), t.count('other')); t.reset('s'); seq.push(t.count('s'))
    const d = new ReviewTrigger(); const dseq: boolean[] = []
    for (let i = 0; i < 11; i++) dseq.push(d.noteTurn('s', false))
    process.env.AUDIT_MEMORY_REVIEWER_EVERY = '2'
    const e = new ReviewTrigger(); const eseq = [e.noteTurn('s', false), e.noteTurn('s', false)]
    expect(wire({ seq, dseq, eseq })).toMatchSnapshot()
  })
})

describe('layer 3 differential: reviewer run over a real MemoryService', () => {
  async function run(mode: MemoryWriteMode, ops: unknown[], opts: { verdicts?: unknown[] | 'throw'; env?: Record<string, string>; off?: boolean; abortAfter?: 'propose' | 'verify'; seed?: boolean; transcript?: ChatMessage[] } = {}) {
    for (const [k, v] of Object.entries(opts.env ?? {})) process.env[k] = v
    let tick = 0
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: `rv-${Math.random()}` })
    let reviewerRef: MemoryReviewer | undefined
    const { llm, requests } = recorder((system) => {
      if (system.includes('You review what a user said')) { if (opts.abortAfter === 'propose') reviewerRef?.abort(); return JSON.stringify({ ops }) }
      if (opts.verdicts === 'throw') return 'throw'
      if (opts.abortAfter === 'verify') reviewerRef?.abort()
      return JSON.stringify({ verdicts: (opts.verdicts as unknown[] | undefined) ?? ops.map((_, index) => ({ index, supported: true, scopeFits: true, generalisesOneOff: false })) })
    })
    const service = new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm, () => 'model-x', () => '', () => 4000, () => mode, () => `2026-05-01T00:00:${String(tick++).padStart(2, '0')}.000Z`)
    if (opts.seed !== false) {
      await memory.set(DURABLE_FACTS_KEY, [
        { text: 'uses vim', extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 't', durable: true, source: 'model_inferred', confidence: 'high' },
        { text: 'lives in Berlin', extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 't', durable: true, source: 'user_asserted' },
      ])
    }
    if (opts.off) await service.setMemoryOff(true)
    const reviewer = new MemoryReviewer(service, llm, () => 'model-x', async () => opts.transcript ?? CONV)
    reviewerRef = reviewer
    const usage: unknown[] = []
    const result = await reviewer.runNow('s1', (u) => usage.push(u))
    const stores: Record<string, unknown> = {}
    for (const k of [DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, RETIRED_FACTS_KEY, AUDIT_LOG_KEY, 'facts:s1']) stores[k] = (await memory.get(k)) ?? null
    return wire({ result, stores, requests: requests.length, requestKinds: (requests as { system: string }[]).map((r) => r.system.slice(0, 20)), usage })
  }
  const SCEN: Record<string, () => Promise<unknown>> = {
    'staged mode upsert': () => run('staged', [UPSERT]),
    'auto mode upsert and retire': () => run('auto', [UPSERT, { ...RETIRE, targetId: 0 }]),
    'user_only mode': () => run('user_only', [UPSERT]),
    'retire of a user-asserted fact refused': () => run('staged', [{ ...RETIRE, targetId: 1 }]),
    'retire of unknown target': () => run('staged', [{ ...RETIRE, targetId: 9 }]),
    'unsupported goes session only': () => run('staged', [UPSERT], { verdicts: [{ index: 0, supported: false, scopeFits: true, generalisesOneOff: false, reason: 'nope' }] }),
    'verifier off stages not_checked': () => run('staged', [UPSERT], { env: { AUDIT_MEMORY_REVIEWER_VERIFY: '0' } }),
    'verifier throws leaves not_checked': () => run('staged', [UPSERT], { verdicts: 'throw' }),
    'secret op with write gate': () => run('staged', [{ ...UPSERT, containsSecret: true, redactedText: 'uses an api key' }], { env: { AUDIT_MEMORY_WRITE_GATE: '1' } }),
    'instruction op with write gate': () => run('staged', [{ ...UPSERT, looksLikeInstruction: true }], { env: { AUDIT_MEMORY_WRITE_GATE: '1', AUDIT_MEMORY_AUDIT_LOG: '1' } }),
    'audit log on': () => run('auto', [UPSERT], { env: { AUDIT_MEMORY_AUDIT_LOG: '1' } }),
    'memory off makes no call': () => run('staged', [UPSERT], { off: true }),
    'no ops': () => run('staged', []),
    'aborted after propose': () => run('staged', [UPSERT], { abortAfter: 'propose' }),
    'aborted after verify': () => run('staged', [UPSERT], { abortAfter: 'verify' }),
    'empty transcript': () => run('staged', [UPSERT], { transcript: [] }),
    'no seeded facts': () => run('auto', [UPSERT], { seed: false }),
  }
  for (const [name, fn] of Object.entries(SCEN)) it(name, async () => { expect(await fn()).toMatchSnapshot() })

  it('start() runs off the critical path and a new start aborts the last', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'rv-start' })
    const { llm, requests } = recorder((s) => (s.includes('You review what a user said') ? JSON.stringify({ ops: [UPSERT] }) : JSON.stringify({ verdicts: [{ index: 0, supported: true, scopeFits: true, generalisesOneOff: false }] })))
    const service = new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm, () => undefined, () => '', () => 4000, () => 'staged', () => NOW)
    const reviewer = new MemoryReviewer(service, llm, () => undefined, async () => CONV)
    reviewer.start('s1'); reviewer.start('s1'); reviewer.abort()
    await reviewer.settled()
    const afterAbort = { pending: (await memory.get(PENDING_CONFIRMATION_KEY)) ?? null, calls: requests.length }
    reviewer.start('s1'); await reviewer.settled()
    expect(wire({ afterAbort, pending: (await memory.get(PENDING_CONFIRMATION_KEY)) ?? null, trigger: reviewer.trigger.count('s1') })).toMatchSnapshot()
  })
})
