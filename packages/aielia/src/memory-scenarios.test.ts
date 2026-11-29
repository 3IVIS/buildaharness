// The memory_budget and memory_correction layer conversations, deterministically: fixed classifier output per turn,
// run through the real MemoryService. Ported from adapter/tests/test_agent_memory_scenarios.py.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { InMemoryExperienceStore } from '@buildaharness/harness'
import { MemoryService, DEFAULT_MEMORY_BUDGET_CHARS, DURABLE_FACTS_KEY, RETIRED_FACTS_KEY, FACT_CAP } from './memory-service.js'
import type { UserFact } from './fact-extraction.js'
import type { StatedFact } from './turn-intent-classifier.js'

const BUDGET_FACTS = [
  "The user's dentist is Dr. Okafor on Elm Street.", "The user's daughter is named Priya.", "The user's flat number is 14B.", "The user's manager is Tomasz.",
  "The user's car is a green Skoda Fabia.", "The user's gym is Ironworks on Mill Lane.", "The user's bank is Halifax.", "The user's cat is called Biscuit.",
  "The user's sister lives in Leeds.", "The user's wifi network is called Heron.", "The user's passport expires in March 2031.", "The user's favourite author is Ursula Le Guin.",
  "The user's blood type is O negative.", "The user's landlord is Mrs. Patel.", "The user's train line is the Hope Valley route.", "The user's accountant is Wen Zhao.",
  "The user's allotment plot is number 22.", "The user's flight to Lisbon is on 3 June.", "The user's nephew's birthday is 9 August.", "The user's vet is Paws Corner.",
  "The user's pharmacy is on Station Road.", "The user's bike is a blue Brompton.", "The user's book club meets on Thursdays.", "The user's coffee order is a flat white.",
  "The user's team is called Platform.",
]

const llm = { async *callChat() { yield '' }, async callChatSync() { return '' }, async callChatStructured() { return { content: JSON.stringify({ contradictions: [], corroborations: [] }) } } }
let tick = 0
const clock = () => new Date(Date.UTC(2026, 0, 1) + 1000 * tick++).toISOString()
/** A new service over the same adapter is a new process over the same persisted store. */
const serviceOver = (memory: InMemoryAdapter) =>
  new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm as never, () => undefined, () => '', () => DEFAULT_MEMORY_BUDGET_CHARS, () => 'staged', clock)
const item = (text: string, over: Partial<StatedFact> = {}): StatedFact => ({ text, durable: true, confidence: 'high', category: 'other', containsSecret: false, looksLikeInstruction: false, ...over })

beforeEach(() => { process.env.AUDIT_MEMORY_WRITE_GATE = '1'; process.env.AUDIT_MEMORY_AUDIT_LOG = '1' })
afterEach(() => { delete process.env.AUDIT_MEMORY_WRITE_GATE; delete process.env.AUDIT_MEMORY_AUDIT_LOG })

async function stateAll(texts: string[]) {
  const memory = new InMemoryAdapter()
  const service = serviceOver(memory)
  for (const [i, text] of texts.entries()) await service.recordFacts(`s${Math.floor(i / 5)}`, 'hi', [item(text)])
  return { memory, loaded: serviceOver(memory) }
}
const shownLines = (block: string) => block.split('\n').filter((l) => l.startsWith('- '))

describe('memory_budget', () => {
  it('the first stated fact survives 25 facts and a new session', async () => {
    const { memory, loaded } = await stateAll(BUDGET_FACTS)
    expect(((await memory.get(DURABLE_FACTS_KEY)) as UserFact[])).toHaveLength(25)
    const { facts, factsBlock } = await loaded.loadFacts('s-new')
    expect(facts).toHaveLength(25)
    // What the pre-M1 renderer would show on the same facts: the first one is evicted.
    expect(facts.slice(-FACT_CAP).map((f) => f.text)).not.toContain(BUDGET_FACTS[0])
    expect(loaded.getLastInjection()?.notShown).toBe(0)
    expect(factsBlock.length).toBeLessThanOrEqual(DEFAULT_MEMORY_BUDGET_CHARS)
    for (const text of BUDGET_FACTS) expect(factsBlock).toContain(`- ${text}`)
  })

  it('100 facts fit; 300 do not, the block stays in budget and the drop count is exact', async () => {
    const texts = (n: number) => Array.from({ length: n }, (_, i) => `the user has durable fact number ${i + 1}`)
    const small = await stateAll(texts(100))
    const loaded = await small.loaded.loadFacts('s-new')
    expect(loaded.facts).toHaveLength(100)
    expect(loaded.factsBlock.length).toBeLessThanOrEqual(DEFAULT_MEMORY_BUDGET_CHARS)
    expect(small.loaded.getLastInjection()?.notShown).toBe(0)
    expect(shownLines(loaded.factsBlock)).toContain('- the user has durable fact number 1')

    const big = await stateAll(texts(300))
    const over = await big.loaded.loadFacts('s-new')
    const dropped = big.loaded.getLastInjection()!.notShown
    expect(over.factsBlock.length).toBeLessThanOrEqual(DEFAULT_MEMORY_BUDGET_CHARS)
    expect(dropped).toBeGreaterThan(0)
    expect(shownLines(over.factsBlock).length + dropped).toBe(300)
  })
})

describe('memory_correction', () => {
  const ACME = 'The user works at Acme Robotics as a controls engineer.'
  const GLOBEX = 'The user is employed by Globex Marine.'
  const employer = (text: string) => item(text, { key: 'employer', category: 'occupation' })

  async function stated(first: StatedFact, second: StatedFact) {
    const memory = new InMemoryAdapter()
    const service = serviceOver(memory)
    await service.recordFacts('s1', 'hi', [first])
    await service.recordFacts('s2', 'hi', [second])
    return { memory, service }
  }

  it('a keyed correction leaves one live value, with the old one in history', async () => {
    const { memory } = await stated(employer(ACME), employer(GLOBEX))
    const fresh = serviceOver(memory)
    const { facts, factsBlock } = await fresh.loadFacts('s3')
    expect(facts.filter((f) => f.key === 'employer').map((f) => f.text)).toEqual([GLOBEX])
    expect(factsBlock).toContain('Globex Marine')
    expect(factsBlock).not.toContain('Acme')
    expect(facts[0].supersedes).toBe(ACME)
    const retired = (await memory.get(RETIRED_FACTS_KEY)) as UserFact[]
    expect(retired.map((f) => f.text)).toEqual([ACME])
    expect(retired[0].retiredAt).toBeTruthy()
    const log = await fresh.getAuditLog(10)
    expect(log.map((e) => [e.op, e.store])).toEqual([['add', 'durable'], ['replace', 'durable']])
    expect(log[1].before?.text).toBe(ACME)
    expect(log[1].after?.text).toBe(GLOBEX)
  })

  it('the correction is undoable exactly', async () => {
    const { memory, service } = await stated(employer(ACME), employer(GLOBEX))
    const log = await service.getAuditLog(10)
    expect((await service.undoAudit(log.at(-1)!.seq)).ok).toBe(true)
    expect(((await memory.get(DURABLE_FACTS_KEY)) as UserFact[]).map((f) => f.text)).toEqual([ACME])
    expect(await memory.get(RETIRED_FACTS_KEY)).toBeUndefined()
  })

  it('without a key both facts accumulate (fail open)', async () => {
    const { memory } = await stated(item(ACME, { category: 'occupation' }), item(GLOBEX, { category: 'occupation' }))
    const { factsBlock } = await serviceOver(memory).loadFacts('s3')
    expect(factsBlock).toContain('Acme')
    expect(factsBlock).toContain('Globex')
    expect(await memory.get(RETIRED_FACTS_KEY)).toBeUndefined()
  })

  it('restating the same value is a no-op', async () => {
    const { memory, service } = await stated(employer(ACME), employer(ACME))
    expect((await memory.get(DURABLE_FACTS_KEY)) as UserFact[]).toHaveLength(1)
    expect(await memory.get(RETIRED_FACTS_KEY)).toBeUndefined()
    expect((await service.getAuditLog(10)).map((e) => e.op)).toEqual(['add'])
  })
})
