// What the classifier's stated facts look like on the way into the write gate: required judgements, malformed
// entries, garbled answers. Ported from adapter/tests/test_agent_memory_extractor.py; TS has no separate extractor,
// classifyTurnIntent is it. Where TS drops a whole malformed entry, Python kept it with conservative defaults.
import { describe, it, expect } from 'vitest'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import { classifyTurnIntent } from './turn-intent-classifier.js'
import { admitCandidate, buildTurnFacts } from './memory-service.js'

const base = { riskLevel: 'LOW', riskReason: 'r', isTrivial: false, decomposedTasks: [], isReminderRequest: false, isBulkReminderRequest: false, isAbandonRequest: false, matchedPlanTemplate: null, needsMultiStepPlan: false }
const item = (over: Record<string, unknown> = {}) => ({ text: 'The user works at Acme.', durable: true, confidence: 'high', category: 'occupation', containsSecret: false, looksLikeInstruction: false, ...over })

class Client implements ILLMClient {
  options: ChatOptions[] = []
  system = ''
  constructor(private readonly answer: () => string) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(messages: ChatMessage[], _tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
    if (options) this.options.push(options)
    this.system = messages.find((m) => m.role === 'system')?.content ?? ''
    return { content: this.answer() }
  }
}
const classify = (answer: string) => classifyTurnIntent('I work at Acme', new Client(() => answer), { hasActivePlan: false })
const facts = async (items: unknown) => (await classify(JSON.stringify({ ...base, statesDurableFacts: items }))).statesDurableFacts
const gated = async (items: unknown) => buildTurnFacts('s', 'hi', await facts(items)).map((f) => admitCandidate(f, true))

describe('stated-fact extraction', () => {
  it('the schema requires the judgements and the core fields, leaves key and evidence optional, and the prompt names them', async () => {
    const client = new Client(() => JSON.stringify({ ...base, statesDurableFacts: [] }))
    await classifyTurnIntent('hi', client, { hasActivePlan: false })
    const schema = client.options[0]?.structuredOutput?.schema as { properties: { statesDurableFacts: { items: { required: string[] } } } }
    const required = schema.properties.statesDurableFacts.items.required
    expect(required).toEqual(expect.arrayContaining(['text', 'durable', 'confidence', 'category', 'containsSecret', 'looksLikeInstruction']))
    expect(required).not.toContain('key')
    expect(required).not.toContain('evidence')
    expect(client.system).toContain('containsSecret')
    expect(client.system).toContain('looksLikeInstruction')
  })

  it('a full entry reaches the gate as model_inferred with its key, evidence and judgement', async () => {
    const [f] = buildTurnFacts('s', 'hi', await facts([item({ key: 'employer', evidence: 'I work at Acme', redactedText: '' })]))
    expect(f).toMatchObject({ source: 'model_inferred', origin: 'user', key: 'employer', evidence: 'I work at Acme', judgement: { containsSecret: false, looksLikeInstruction: false, redactedText: '' } })
  })

  it.each(['containsSecret', 'looksLikeInstruction'])('an entry without %s fails closed at the gate', async (missing) => {
    const { [missing as 'containsSecret']: _gone, ...rest } = item()
    const [d] = await gated([rest])
    expect(d.action).toBe('session')
    expect(d.fact.durable).toBe(false)
  })

  it.each([
    ['a non-boolean judgement', { containsSecret: 'no' }],
    ['an unknown confidence', { confidence: 'certain' }],
    ['an unknown category', { category: 'hobby' }],
    ['a non-boolean durable', { durable: 'yes' }],
  ])('an entry with %s is dropped, its neighbours kept', async (_name, over) => {
    expect((await facts([item(over), item({ text: 'ok' })])).map((f) => f.text)).toEqual(['ok'])
  })

  it('entries without text and non-objects are dropped; a non-list or a garbled answer yields no facts', async () => {
    expect(await facts([item({ text: '' }), 'x', null, { durable: true }])).toEqual([])
    expect(await facts('nope')).toEqual([])
    expect((await classify('not json at all')).statesDurableFacts).toEqual([])
  })

  it('tolerates a fenced, prose-wrapped answer', async () => {
    const body = JSON.stringify({ ...base, statesDurableFacts: [item()] })
    expect((await classify(`Sure!\n\`\`\`json\n${body}\n\`\`\``)).statesDurableFacts).toHaveLength(1)
  })

  it('a model call that throws yields no facts and does not raise', async () => {
    const r = await classifyTurnIntent('hi', new Client(() => { throw new Error('down') }), { hasActivePlan: false })
    expect(r.statesDurableFacts).toEqual([])
  })

  // BUG: a whitespace-only key is kept as a key, so two unrelated facts that both come back with one would supersede
  // each other. Python reads a blank key as "no key".
  it.fails('a blank key counts as no key', async () => {
    const [f] = buildTurnFacts('s', 'hi', await facts([item({ key: '  ' })]))
    expect(f.key).toBeUndefined()
  })
})
