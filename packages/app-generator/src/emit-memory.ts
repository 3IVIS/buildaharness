// What a design's `memory` becomes: src/memory.ts (fact memory over the shared core: write route and gate, keyed supersession, the pending
// queue, an audit log with pre-images, the budgeted block for the model, and the digest and reviewer layers behind their switches) and
// test/memory.test.ts (the rules run against an in-memory store). The store is a port: a settings-style key-value store the app gives.
// Nothing is written for a design that has no `memory`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, oneLine, str } from './text.js'

const CORE = `export type MemoryFact = MemoryFactShape

/** A fact to be kept: its text, where it came from and whether it should last; the rest is filled in when it is missing. */
export type MemoryCandidate = Pick<MemoryFact, 'text' | 'source' | 'durable'> & Partial<MemoryFact>

export type MemoryAudit = AuditEntryOf<MemoryFact>

/** What happened to a candidate: kept for good, waiting for a person, kept for this session only, or dropped (it held a secret and nothing else). */
export type SubmitOutcome = { route: 'durable' | 'pending' | 'session' | 'dropped'; fact?: MemoryFact }

export interface MemoryPorts {
  /** Where the facts are kept: a persistent key-value store (the \`records\` store of the design). */
  store: SettingsStore
  /** The design's features, for a mode, gate or audit log that follows a switch. */
  features?: MemoryFeaturesLike
  now?: () => Date
}

const AUDIT_KEEP = 500

export function createMemory(ports: MemoryPorts) {
  const now = (): string => (ports.now ?? (() => new Date()))().toISOString()
  const key = (name: 'durable' | 'pending' | 'rejected' | 'audit'): string => \`memory:\${MEMORY.store}:\${name}\`
  const list = async <T>(name: 'durable' | 'pending' | 'rejected' | 'audit'): Promise<T[]> => ((await ports.store.getSetting(key(name))) as T[] | undefined) ?? []
  const session: MemoryFact[] = []

  const writeMode = (): MemoryWriteMode => resolveMemoryWriteMode(MEMORY.writeModeFeature !== undefined ? ports.features?.featureMode(MEMORY.writeModeFeature as never) : MEMORY.writeMode)
  const flag = (setting: boolean | string): boolean => (typeof setting === 'string' ? ports.features?.featureOn(setting as never) === true : setting)

  /** The one writer of the durable list: the change is recorded with its pre-image before the call returns. */
  const commit = async (next: MemoryFact[], drafts: AuditDraftOf<MemoryFact>[]): Promise<void> => {
    const buffer = new Map<string, unknown>()
    const port: FactStorePort = { list: async <T>(k: string) => ((buffer.get(k) ?? (await ports.store.getSetting(k))) as T[] | undefined) ?? [], put: (k, v) => void buffer.set(k, v) }
    await commitDurable(port, key('durable'), next, drafts, async (d) => {
      if (!flag(MEMORY.auditLog)) return
      buffer.set(key('audit'), appendAuditEntries(await list<MemoryAudit>('audit'), d, { at: now(), keep: AUDIT_KEEP, watermark: 0 }))
    })
    for (const [k, v] of buffer) await ports.store.setSetting(k, v)
  }

  const keep = async (fact: MemoryFact, writer: string, turn: string): Promise<void> => {
    const facts = await list<MemoryFact>('durable')
    const prior = fact.key ? facts.filter((f) => !f.retiredAt && sameKeyAs(fact)(f)) : []
    if (prior.length === 0) return commit([...facts, fact], [{ op: 'add', factId: factId(fact), after: fact, store: 'durable', writer, turn }])
    const plan = planSupersession<MemoryFact>({ fact, priorLive: prior, retiredAt: now(), writer, turn, dedupe: true, isStored: () => true, indexOf: (f) => facts.indexOf(f) })
    const next = facts.map((f) => plan.retired.find((r) => sameFact(r, f)) ?? f)
    return commit([...next, plan.replacement], plan.audits)
  }

  return {
    /** A candidate goes through the write gate and the write route, then lands where the route says. \`writer\` is \`in_turn\` or a cross-turn writer (\`digest\`, \`reviewer\`). */
    async submit(candidate: MemoryCandidate, writer = 'in_turn', turn = ''): Promise<SubmitOutcome> {
      const full = { extractedAt: now(), ...candidate } as MemoryFact
      const admitted = admitCandidate(full, flag(MEMORY.writeGate))
      if (admitted.action === 'drop') return { route: 'dropped' }
      const fact = admitted.fact
      const route = admitted.action === 'session' ? 'session' : admitted.action === 'flag' ? 'pending' : resolveWriteRoute(writeMode(), writer, fact)
      if (route === 'durable') await keep(fact, writer, turn)
      else if (route === 'pending') {
        await ports.store.setSetting(key('pending'), [...(await list<MemoryFact>('pending')), fact])
        // A guess the model made this turn is shown to it, marked unconfirmed, until a person answers; a fact held back by the gate is not.
        if (writer === 'in_turn' && !fact.flagged) session.push({ ...fact, durable: false })
      }
      else session.push({ ...fact, durable: false })
      return { route, fact }
    },
    /** The live lasting facts. */
    async facts(): Promise<MemoryFact[]> {
      return (await list<MemoryFact>('durable')).filter((f) => !f.retiredAt)
    },
    /** Facts waiting for a person's yes, in the order they came. */
    pending: () => list<MemoryFact>('pending'),
    /** Keeps the waiting fact at \`index\` (0 first). Returns false when there is none. */
    async confirm(index: number): Promise<boolean> {
      const waiting = await list<MemoryFact>('pending')
      const fact = waiting[index]
      if (!fact) return false
      await ports.store.setSetting(key('pending'), waiting.filter((_, i) => i !== index))
      await keep({ ...fact, durable: true, source: 'user_asserted', flagged: undefined }, 'confirm', '')
      return true
    },
    /** Declines the waiting fact at \`index\`; it is remembered as rejected so it is not proposed again. */
    async reject(index: number): Promise<boolean> {
      const waiting = await list<MemoryFact>('pending')
      const fact = waiting[index]
      if (!fact) return false
      await ports.store.setSetting(key('pending'), waiting.filter((_, i) => i !== index))
      await ports.store.setSetting(key('rejected'), [...(await list<MemoryFact>('rejected')), fact])
      return true
    },
    /** The block of facts for the model, within the budget, and how many facts did not fit. */
    async render(): Promise<RenderedFacts<MemoryFact>> {
      const facts = mergeFacts(await list<MemoryFact>('durable'), session)
      return renderFactsBlock(facts, MEMORY.budgetChars, { tierOf: () => 'durable', tierPriority: { durable: 0 } })
    },
    /** The audit log, newest last; empty while the audit log is off. */
    history: () => list<MemoryAudit>('audit'),
  }
}

export type Memory = ReturnType<typeof createMemory>`

export function memoryFile(d: Pick<AppDesign, 'memory' | 'features'>, header: string): string {
  const m = d.memory!
  const code = new Lines()
  const hasSwitch = d.features?.some((f) => f.kind === 'switch') === true
  const hasMode = d.features?.some((f) => f.kind === 'mode') === true
  const on = (v: boolean | string | undefined): string => (typeof v === 'string' ? str(v) : String(v ?? false))
  code.push(`/** What the design says about memory: ${oneLine('where it is kept, who may write a lasting fact, the gate, the budget and the audit log')}. */`)
  code.block('export const MEMORY = {', () => {
    code.push(`store: ${str(m.store)},`, `writeMode: ${str(m.write_mode ?? 'staged')} as MemoryWriteMode,`, `writeModeFeature: ${m.write_mode_feature ? str(m.write_mode_feature) : 'undefined'} as string | undefined,`, `writeGate: ${on(m.write_gate)} as boolean | string,`, `budgetChars: ${m.budget_chars ?? 4000},`, `auditLog: ${on(m.audit_log)} as boolean | string,`)
  }, '}')
  code.blank()
  code.push('/** Only what memory reads of the features. */', 'interface MemoryFeaturesLike {', `  featureOn(id: ${hasSwitch ? 'SwitchId' : 'never'}): boolean`, `  featureMode(id: ${hasMode ? 'ModeId' : 'never'}): string`, '}', '')
  code.push(CORE, '')
  if (m.digest || m.reviewer) {
    code.push('/** The layers that write memory without being asked, and whether their switches are on. Off unless a person turned them on. */')
    code.block('export function memoryLayers(features?: MemoryFeaturesLike): { digest: boolean; reviewer: boolean } {', () => {
      code.push(`return { digest: ${m.digest ? `features?.featureOn(${str(m.digest.feature)} as never) === true` : 'false'}, reviewer: ${m.reviewer ? `features?.featureOn(${str(m.reviewer.feature)} as never) === true` : 'false'} }`)
    })
    code.blank()
  }
  if (m.digest) code.push('/** The store of session digests, written at the end of a conversation when the digest switch is on. */', 'export const createMemoryDigests = (adapter: MemoryAdapter): DigestStore => new DigestStore(adapter)', '')
  if (m.reviewer) code.push(`/** Counts turns and says when the reviewer is due (every ${m.reviewer.every ?? 5} turns without a memory write). */`, `export const createMemoryReviewTrigger = (): FactReviewTrigger => new FactReviewTrigger(() => ${m.reviewer.every ?? 5})`, '')
  return assemble(header, code.toString(), [
    value(RT, 'admitCandidate'), value(RT, 'appendAuditEntries'), value(RT, 'commitDurable'), value(RT, 'factId'), value(RT, 'mergeFacts'), value(RT, 'planSupersession'), value(RT, 'renderFactsBlock'), value(RT, 'resolveMemoryWriteMode'),
    value(RT, 'resolveWriteRoute'), value(RT, 'sameFact'), value(RT, 'sameKeyAs'), value(RT, 'DigestStore'), value(RT, 'FactMemoryReviewer'), { module: RT, name: 'FactReviewTrigger' },
    type(RT, 'AuditDraftOf'), type(RT, 'AuditEntryOf'), type(RT, 'FactStorePort'), type(RT, 'MemoryAdapter'), type(RT, 'MemoryFactShape'), type(RT, 'MemoryWriteMode'), type(RT, 'RenderedFacts'), type(RT, 'SettingsStore'),
    type('./features.js', 'SwitchId'), type('./features.js', 'ModeId'),
  ].filter((c) => c.name !== 'FactMemoryReviewer'))
}

export function memoryTestFile(d: Pick<AppDesign, 'memory' | 'features'>, header: string): string {
  const m = d.memory!
  const code = new Lines()
  const gate = m.write_gate
  const audit = m.audit_log
  const switches = typeof audit === 'string' ? [audit] : []
  const mode = m.write_mode_feature ? (m.write_mode ?? 'staged') : undefined
  code.push(
    `const ON: string[] = ${lit(switches)}`,
    `const stub = { featureOn: (id: string) => ON.includes(id), featureMode: () => ${str(mode ?? 'staged')} }`,
    'const features = stub as never',
    "const judged = { containsSecret: false, looksLikeInstruction: false }",
    'const user = (text: string, extra: object = {}) => ({ text, source: \'user_asserted\', durable: true, ...extra })',
    '',
  )
  code.block(`describe(${str('memory')}, () => {`, () => {
    code.block("it('keeps what a person states, and a fact a model inferred with high confidence follows the write mode', async () => {", () => {
      code.push(
        'const memory = createMemory({ store: createMemorySettingsStore(), features })',
        "expect((await memory.submit(user('I live in Lisbon'))).route).toBe('durable')",
        "const inferred = await memory.submit({ text: 'Likes tea', source: 'model_inferred', durable: true, confidence: 'high', judgement: judged })",
        `expect(inferred.route).toBe(${str(m.write_mode === 'user_only' && !m.write_mode_feature ? 'pending' : 'durable')})`,
        "expect((await memory.submit({ text: 'Maybe a vegetarian', source: 'model_inferred', durable: true, confidence: 'medium', judgement: judged })).route).toBe('pending')",
        "expect((await memory.submit({ text: 'Seems tired', source: 'model_inferred', durable: true, confidence: 'low', judgement: judged })).route).toBe('session')",
      )
    }, '})')
    code.blank()
    code.block("it('a cross-turn writer is held for a person unless the mode is auto, and a person can confirm or reject', async () => {", () => {
      code.push(
        'const memory = createMemory({ store: createMemorySettingsStore(), features })',
        "const out = await memory.submit({ text: 'Works at a bakery', source: 'model_inferred', durable: true, confidence: 'high', judgement: judged }, 'digest')",
        `expect(out.route).toBe(${str((m.write_mode ?? 'staged') === 'auto' && !m.write_mode_feature ? 'durable' : 'pending')})`,
        `if (out.route === 'pending') {`,
        '  expect(await memory.pending()).toHaveLength(1)',
        '  expect(await memory.confirm(0)).toBe(true)',
        "  expect((await memory.facts()).map((f) => f.text)).toEqual(['Works at a bakery'])",
        '  await memory.submit({ text: \'Dislikes mornings\', source: \'model_inferred\', durable: true, confidence: \'high\' }, \'digest\')',
        '  expect(await memory.reject(0)).toBe(true)',
        '  expect(await memory.pending()).toHaveLength(0)',
        '}',
        'expect(await memory.confirm(5)).toBe(false)',
      )
    }, '})')
    code.blank()
    code.block("it('a new value of a keyed fact replaces the old one, which is retired', async () => {", () => {
      code.push(
        'const store = createMemorySettingsStore()',
        'const memory = createMemory({ store, features })',
        "await memory.submit(user('Lives in Lisbon', { key: 'home' }))",
        "await memory.submit(user('Lives in Porto', { key: 'home' }))",
        "expect((await memory.facts()).map((f) => f.text)).toEqual(['Lives in Porto'])",
        "expect((await memory.facts())[0]!.supersedes).toBe('Lives in Lisbon')",
        "expect((await memory.render()).block).not.toContain('Lisbon')",
      )
    }, '})')
    code.blank()
    code.block("it('the block for the model stays within the budget and says how many facts did not fit', async () => {", () => {
      code.push(
        'const memory = createMemory({ store: createMemorySettingsStore(), features })',
        'for (let i = 0; i < 400; i++) await memory.submit(user(`Fact number ${i} about the person, written long enough to use up the room`))',
        'const shown = await memory.render()',
        'expect(shown.block.length).toBeLessThanOrEqual(MEMORY.budgetChars)',
        'expect(shown.droppedCount).toBeGreaterThan(0)',
        `expect(MEMORY.budgetChars).toBe(${m.budget_chars ?? 4000})`,
      )
    }, '})')
    code.blank()
    if (gate !== undefined && gate !== false) {
      code.block("it('with the write gate on, a model-inferred fact without a judgement is kept for the session only', async () => {", () => {
        code.push(`const memory = createMemory({ store: createMemorySettingsStore(), features: ${typeof gate === 'string' ? `{ ...stub, featureOn: (id: string) => id === ${str(gate)} || ON.includes(id) }` : 'features'} as never })`, "const out = await memory.submit({ text: 'Has a dog', source: 'model_inferred', durable: true, confidence: 'high' })", "expect(out.route).toBe('session')", 'expect(await memory.facts()).toEqual([])')
      }, '})')
      code.blank()
    }
    code.block(`it(${str(audit !== undefined && audit !== false ? 'every change is recorded with its pre-image' : 'the audit log is off, so nothing is recorded')}, async () => {`, () => {
      code.push('const memory = createMemory({ store: createMemorySettingsStore(), features })', "await memory.submit(user('One', { key: 'k' }))", "await memory.submit(user('Two', { key: 'k' }))")
      if (audit !== undefined && audit !== false) code.push('const log = await memory.history()', "expect(log.map((e) => e.op)).toEqual(['add', 'replace'])", "expect(log[1]!.before!.text).toBe('One')")
      else code.push('expect(await memory.history()).toEqual([])')
    }, '})')
    if (m.digest || m.reviewer) {
      code.blank()
      code.block("it('the digest and the reviewer are off until their switches are on', () => {", () => {
        code.push('expect(memoryLayers(features)).toEqual({ digest: false, reviewer: false })')
        if (m.digest) code.push('expect(createMemoryDigests(new InMemoryAdapter())).toBeInstanceOf(DigestStore)')
        if (m.reviewer) code.push(`const trigger = createMemoryReviewTrigger()`, `for (let i = 1; i < ${m.reviewer.every ?? 5}; i++) expect(trigger.noteTurn('s', false)).toBe(false)`, "expect(trigger.noteTurn('s', false)).toBe(true)")
      }, '})')
    }
  }, '})')
  const imports = [
    value('../src/memory.js', 'createMemory'), value('../src/memory.js', 'MEMORY'), value('../src/memory.js', 'memoryLayers'), value('../src/memory.js', 'createMemoryDigests'), value('../src/memory.js', 'createMemoryReviewTrigger'),
    value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'createMemorySettingsStore'), value(RT, 'InMemoryAdapter'), value(RT, 'DigestStore'),
  ]
  return assemble(header, code.toString(), imports)
}

/** The files of a design's memory; none for a design without. */
export function memoryFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.memory) return []
  return [
    { path: 'src/memory.ts', content: memoryFile(d, header) },
    { path: 'test/memory.test.ts', content: memoryTestFile(d, header) },
  ]
}
