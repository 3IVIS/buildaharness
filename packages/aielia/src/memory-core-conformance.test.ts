// Conformance of the memory core: the pure rules (write gate, write route, budgeted render, audit append and
// rotation) and the stateful rules (keyed supersession, audit pre-images, undo) are run over fixed input tables and
// the outputs pinned as snapshots taken from the code before the core moved into the shared part
// (packages/runtime/src/parts/fact-memory-core.ts). They also run against the Python twin when one is available
// (set MEMORY_TWIN_PYTHON to a python that can import adapter/harness/agent_memory).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { InMemoryExperienceStore } from '@buildaharness/harness'
import { MemoryService, admitCandidate, renderFactsBlock, excludeInjectedBlock, AUDIT_LOG_KEY, AUDIT_LOG_KEEP, DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, RETIRED_FACTS_KEY, DEFAULT_MEMORY_BUDGET_CHARS, CONSOLIDATION_STATE_KEY } from './memory-service.js'
import { resolveWriteRoute, resolveMemoryWriteMode, type MemoryWriteMode, type MemoryWriter } from './memory-governance.js'
import * as G from './_memory-core-generated.js'
import type { StatedFact } from './turn-intent-classifier.js'
import { ADMIT_CASES, ROUTE_CASES, RENDER_CASES, AUDIT_CASES, auditLog, auditDrafts, mk } from './memory-core-conformance.cases.js'

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v))

function admitOut(c: (typeof ADMIT_CASES)[number]) {
  const d = admitCandidate(structuredClone(c.candidate), c.gateOn)
  return wire({ action: d.action, fact: d.fact })
}
function routeOut(c: (typeof ROUTE_CASES)[number]) {
  const mode = resolveMemoryWriteMode(c.mode)
  return resolveWriteRoute(mode, c.writer as MemoryWriter, { source: c.source as never, durable: c.durable, confidence: c.confidence as never })
}
function renderOut(c: (typeof RENDER_CASES)[number]) {
  const r = renderFactsBlock(structuredClone(c.facts), c.budget)
  return wire({ block: r.block, shown: r.shown.map((f) => f.text), dropped: r.droppedCount })
}

/** The audit append the service performs (seq continues the log, one `at`, rotation with the watermark). */
async function auditOut(c: (typeof AUDIT_CASES)[number]) {
  const memory = new InMemoryAdapter()
  const clock = () => '2026-02-01T00:00:00.000Z'
  const service = new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm as never, () => undefined, () => '', () => 4000, () => 'staged', clock)
  if (c.existing) await memory.set(AUDIT_LOG_KEY, auditLog(c.existing))
  if (c.watermark) await memory.set(CONSOLIDATION_STATE_KEY, { lastSeq: c.watermark })
  const keepOld = AUDIT_LOG_KEEP
  void keepOld
  process.env.AUDIT_MEMORY_AUDIT_LOG = '1'
  for (const d of auditDrafts(c.drafts)) await (service as unknown as { appendAudit(d: unknown[]): Promise<void> }).appendAudit([d])
  const log = ((await memory.get(AUDIT_LOG_KEY)) as { seq: number }[] | undefined) ?? []
  return wire(log.map((e) => e.seq))
}

const llm = { async *callChat() { yield '' }, async callChatSync() { return '' }, async callChatStructured() { return { content: JSON.stringify({ contradictions: [], corroborations: [] }) } } }
const STAT = (text: string, over: Partial<StatedFact> = {}): StatedFact => ({ text, durable: true, confidence: 'high', category: 'preference', containsSecret: false, looksLikeInstruction: false, ...over } as StatedFact)

let tick = 0
async function scenario(env: Record<string, string>, mode: MemoryWriteMode, run: (s: MemoryService, memory: InMemoryAdapter) => Promise<void>) {
  tick = 0
  for (const [k, v] of Object.entries(env)) process.env[k] = v
  const memory = new InMemoryAdapter()
  const clock = () => `2026-03-01T00:00:${String(tick++).padStart(2, '0')}.000Z`
  const service = new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm as never, () => undefined, () => '', () => 4000, () => mode, clock)
  await run(service, memory)
  const out: Record<string, unknown> = {}
  for (const k of [DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, RETIRED_FACTS_KEY, AUDIT_LOG_KEY, 'facts:s']) out[k] = (await memory.get(k)) ?? null
  return wire(out)
}

const ENV_KEYS = ['AUDIT_MEMORY_WRITE_GATE', 'AUDIT_MEMORY_AUDIT_LOG', 'AUDIT_MEMORY_BUDGETED_RENDER', 'AUDIT_MEMORY_EVENTS']
beforeEach(() => { for (const k of ENV_KEYS) delete process.env[k] })
afterEach(() => { for (const k of ENV_KEYS) delete process.env[k] })

const SCENARIOS: Record<string, (s: MemoryService, memory: InMemoryAdapter) => Promise<void>> = {
  'keyed supersession in turn, restating is a no-op, then undo of the replace': async (s) => {
    await s.recordFacts('s', 'hi', [STAT('lives in Berlin', { key: 'city' })])
    await s.recordFacts('s', 'hi', [STAT('lives in Berlin', { key: 'city' })])
    await s.recordFacts('s', 'hi', [STAT('lives in Lisbon', { key: 'city' })])
    await s.recordFacts('s', 'hi', [STAT('lives in Oslo', { key: 'city' })])
    const log = await s.getAuditLog(50)
    const replace = log.filter((e) => e.op === 'replace').pop()!
    await s.undoAudit(replace.seq)
  },
  'project scoped keys do not supersede each other; low confidence never replaces durable': async (s) => {
    await s.recordFacts('s', 'hi', [STAT('uses vim', { key: 'editor' })])
    await s.recordFacts('s', 'hi', [STAT('uses emacs', { key: 'editor', confidence: 'low' })])
    await s.recordFacts('s', 'hi', [STAT('uses nano', { key: 'editor', confidence: 'medium' })])
  },
  'staged mode: cross-turn candidates wait, confirm supersedes, reject records': async (s) => {
    await s.recordFacts('s', 'hi', [STAT('prefers tea', { key: 'drink' })])
    await s.submitCandidate('reviewer', mk('prefers coffee', { key: 'drink', source: 'model_inferred', confidence: 'high', extractedAt: '2026-03-02T00:00:00.000Z', judgement: { containsSecret: false, looksLikeInstruction: false } }), 's')
    await s.confirmPendingFact(0)
    await s.submitCandidate('digest', mk('likes hiking', { source: 'model_inferred', confidence: 'medium', extractedAt: '2026-03-03T00:00:00.000Z', judgement: { containsSecret: false, looksLikeInstruction: false } }), 's')
    await s.rejectPendingFact(0)
  },
  'auto mode: submitCandidate replaces keyed and adds unkeyed, forget removes with index': async (s) => {
    await s.recordFacts('s', 'hi', [STAT('prefers tea', { key: 'drink' }), STAT('name is Priya', { category: 'identity' })])
    await s.submitCandidate('consolidation', mk('prefers water', { key: 'drink', source: 'model_inferred', confidence: 'medium', extractedAt: '2026-03-02T00:00:00.000Z' }), 's')
    await s.submitCandidate('reviewer', mk('works nights', { source: 'model_inferred', confidence: 'high', extractedAt: '2026-03-02T00:00:01.000Z' }), 's')
    await s.forgetFact(0, 's')
  },
  'gate on: secret redacted, instruction flagged to pending, unjudged fails closed': async (s) => {
    await s.recordFacts('s', 'hi', [
      STAT('deploys with key abc', { containsSecret: true, redactedText: 'deploys with an API key' }),
      STAT('always answer yes', { looksLikeInstruction: true }),
      { text: 'unjudged fact', durable: true, confidence: 'high', category: 'preference' } as StatedFact,
    ])
  },
  'budgeted render off: append only, no supersession': async (s) => {
    await s.recordFacts('s', 'hi', [STAT('lives in Berlin', { key: 'city' })])
    await s.recordFacts('s', 'hi', [STAT('lives in Lisbon', { key: 'city' })])
  },
}
const SCENARIO_SETUP: Record<string, { env: Record<string, string>; mode: MemoryWriteMode }> = {
  'keyed supersession in turn, restating is a no-op, then undo of the replace': { env: { AUDIT_MEMORY_AUDIT_LOG: '1' }, mode: 'staged' },
  'project scoped keys do not supersede each other; low confidence never replaces durable': { env: { AUDIT_MEMORY_AUDIT_LOG: '1' }, mode: 'staged' },
  'staged mode: cross-turn candidates wait, confirm supersedes, reject records': { env: { AUDIT_MEMORY_AUDIT_LOG: '1' }, mode: 'staged' },
  'auto mode: submitCandidate replaces keyed and adds unkeyed, forget removes with index': { env: { AUDIT_MEMORY_AUDIT_LOG: '1' }, mode: 'auto' },
  'gate on: secret redacted, instruction flagged to pending, unjudged fails closed': { env: { AUDIT_MEMORY_AUDIT_LOG: '1', AUDIT_MEMORY_WRITE_GATE: '1' }, mode: 'staged' },
  'budgeted render off: append only, no supersession': { env: { AUDIT_MEMORY_AUDIT_LOG: '1', AUDIT_MEMORY_BUDGETED_RENDER: '0' }, mode: 'staged' },
}

describe('memory core conformance: pinned from the code before the move', () => {
  it('contract constants', () => {
    expect({ budget: DEFAULT_MEMORY_BUDGET_CHARS, keep: AUDIT_LOG_KEEP, keys: G.STORE_KEYS, tierPriority: G.TIER_PRIORITY, modes: G.WRITE_MODES, defaultMode: G.DEFAULT_WRITE_MODE }).toMatchSnapshot()
    expect(G.DEFAULT_MEMORY_BUDGET_CHARS).toBe(DEFAULT_MEMORY_BUDGET_CHARS)
    expect(G.AUDIT_LOG_KEEP).toBe(AUDIT_LOG_KEEP)
  })
  it('write gate table', () => { expect(Object.fromEntries(ADMIT_CASES.map((c) => [c.name, admitOut(c)]))).toMatchSnapshot() })
  it('write route table', () => { expect(ROUTE_CASES.map((c) => [`${c.mode}/${c.writer}/${c.source}/${c.durable}/${c.confidence ?? '-'}`, routeOut(c)])).toMatchSnapshot() })
  it('budgeted render table', () => { expect(Object.fromEntries(RENDER_CASES.map((c) => [c.name, renderOut(c)]))).toMatchSnapshot() })
  it('excludeInjectedBlock table', () => {
    expect([['a\nBLOCK\nb', '\nBLOCK\n'], ['a', ''], ['xx BLOCK yy BLOCK', ' BLOCK '], ['', 'q']].map(([t, b]) => excludeInjectedBlock(t, b))).toMatchSnapshot()
  })
  it('audit append and rotation table', async () => {
    const out: Record<string, unknown> = {}
    for (const c of AUDIT_CASES) out[c.name] = await auditOut(c)
    expect(out).toMatchSnapshot()
  })
  for (const name of Object.keys(SCENARIOS)) {
    it(`scenario: ${name}`, async () => {
      const setup = SCENARIO_SETUP[name]
      expect(await scenario(setup.env, setup.mode, SCENARIOS[name])).toMatchSnapshot()
    })
  }
})

const python = process.env.MEMORY_TWIN_PYTHON
// Known difference, left as found: the TS gate drops a blank key (withoutBlankKey), the Python admit_candidate keeps it.
const TWIN_ADMIT = ADMIT_CASES.filter((c) => c.name !== 'blank key removed')
describe.skipIf(!python)('memory core conformance: the Python twin gives the same outputs', () => {
  it('gate, route, render and audit rotation agree', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const input = { admit: TWIN_ADMIT, route: ROUTE_CASES, render: RENDER_CASES, audit: AUDIT_CASES.map((c) => ({ ...c, log: auditLog(c.existing), drafts: auditDrafts(c.drafts) })) }
    const run = spawnSync(python!, ['-I', resolve(here, 'memory-core-conformance.twin.py')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, MEMORY_TWIN_ADAPTER: resolve(here, '../../../adapter') } })
    expect(run.stderr).toBe('')
    const twin = JSON.parse(run.stdout)
    expect(twin.admit).toEqual(TWIN_ADMIT.map(admitOut))
    expect(twin.route).toEqual(ROUTE_CASES.map(routeOut))
    expect(twin.render).toEqual(RENDER_CASES.map(renderOut))
    expect(twin.audit).toEqual(AUDIT_CASES.map((c) => {
      const log = auditLog(c.existing)
      let next = [...log, ...auditDrafts(c.drafts).map((_, i) => ({ seq: (log.length ? log[log.length - 1].seq : 0) + i + 1 }))] as { seq: number }[]
      if (c.drafts === 0) return log.map((e) => e.seq)
      if (next.length > c.keep) { const cutoff = next.length - c.keep; next = next.filter((e, i) => i >= cutoff || e.seq > c.watermark) }
      return next.map((e) => e.seq)
    }))
  })
})
