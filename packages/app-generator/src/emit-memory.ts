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

/** The reviewer's staging, inside the memory: what a proposal may do, written the way Aielia's `stageReviewerOps` does (nothing a person said is retired by a model; a retire waits for a person; an unsupported proposal is kept for the session only). */
const STAGE = `    /**
     * Stages the proposals of the post-turn reviewer. Nothing reaches the lasting facts on its own: a retire of a fact a person stated (or of an unknown one) is refused, every
     * proposal passes the gate, an upsert goes through the write route as writer \`reviewer\`, a retire waits for a person, and a proposal the verifier called unsupported is kept
     * for the session only. \`durableSnapshot\` is the list the reviewer's \`targetId\`s index. All writes follow the last check for a stop.
     */
    async stageReviewerOps(sessionId: string, ops: readonly VerifiedReviewOp[], durableSnapshot: readonly MemoryFact[], signal?: AbortSignal): Promise<StageReviewerResult> {
      const result: StageReviewerResult = { staged: 0, sessionScoped: 0, refused: 0, aborted: false }
      if (await ports.isOff?.()) return { ...result, refused: ops.length }
      const gateOn = flag(MEMORY.writeGate)
      const turn = \`reviewer:\${sessionId}\`
      const base = { extractedAt: now(), sourceTurn: turn, source: 'model_inferred', origin: 'user' }
      const toStage: MemoryFact[] = []
      const toSession: MemoryFact[] = []
      const raw = new Map<MemoryFact, MemoryCandidate>()
      for (const op of ops) {
        if (op.kind === 'retire') {
          const target = typeof op.targetId === 'number' ? durableSnapshot[op.targetId] : undefined
          if (!target || target.source === 'user_asserted') { result.refused++; continue }
          if (op.verification === 'unsupported') { result.refused++; continue }
          const proposal = { ...base, text: target.text, durable: true, confidence: 'medium', category: target.category ?? 'other', project: target.project, evidence: op.evidence, judgement: { containsSecret: false, looksLikeInstruction: false } } as MemoryFact
          const decision = admitCandidate(proposal, gateOn)
          if (decision.action !== 'admit') { result.refused++; continue }
          toStage.push({ ...decision.fact, category: decision.fact.category ?? 'other', proposedOp: 'retire', retireTargetId: factId(target), stagedBy: 'reviewer', verification: op.verification })
          continue
        }
        if (op.kind !== 'upsert' || !op.text) continue
        const candidate = { ...base, text: op.text, durable: true, confidence: 'medium', category: op.category ?? 'other', key: op.key, evidence: op.evidence, judgement: op.judgement } as MemoryFact
        const decision = admitCandidate(candidate, gateOn)
        if (decision.action === 'drop') { result.refused++; continue }
        const fact = decision.fact as MemoryFact
        if (op.verification === 'unsupported' && decision.action !== 'flag') {
          const low = { ...fact, durable: false, confidence: 'low' }
          toSession.push(low)
          raw.set(low, { ...candidate, durable: false, confidence: 'low' })
          continue
        }
        if (op.verification === 'unsupported') { result.refused++; continue }
        if (decision.action === 'session') { const sf = { ...fact, durable: false }; toSession.push(sf); raw.set(sf, { ...candidate, durable: false }); continue }
        const staged = { ...fact, category: fact.category ?? 'other', stagedBy: 'reviewer', verification: op.verification }
        toStage.push(staged)
        raw.set(staged, candidate)
      }
      if (signal?.aborted) return { ...result, aborted: true }
      if (await ports.isOff?.()) return { ...result, refused: ops.length }
      if (toStage.length > 0) {
        const waiting = await list<MemoryFact>('pending')
        const lasting = durableSnapshot
        const fresh = toStage.filter((f) => !waiting.some((p) => p.text === f.text && p.proposedOp === f.proposedOp) && (f.proposedOp === 'retire' || !lasting.some((d) => d.text === f.text)))
        result.refused += toStage.length - fresh.length
        const retires = fresh.filter((f) => f.proposedOp === 'retire')
        if (retires.length > 0) {
          await ports.store.setSetting(key('pending'), [...waiting, ...retires])
          result.staged += retires.length
        }
        for (const f of fresh.filter((x) => x.proposedOp !== 'retire')) {
          const { stagedBy, verification } = f
          const out = await this.submit(raw.get(f) ?? f, 'reviewer', sessionId, { pendingExtras: { stagedBy, verification } })
          if (out.route === 'pending' || out.route === 'durable') result.staged++
          else if (out.route === 'session') result.sessionScoped++
          else result.refused++
        }
      }
      for (const f of toSession) {
        const out = await this.submit(raw.get(f) ?? f, 'reviewer', sessionId)
        if (out.route === 'session') result.sessionScoped++
        else result.refused++
      }
      return result
    },
`

/** The parts of CORE that change when the design asks for more of a fact (`record`, `project_scope`, `supersession`); a design without them gets CORE as it is. */
function coreFor(m: NonNullable<AppDesign['memory']>): string {
  let core = CORE
  const swap = (from: string, to: string): void => {
    if (!core.includes(from)) throw new Error(`memory core changed: ${from.slice(0, 60)}`)
    core = core.replace(from, to)
  }
  const record = m.record
  const extra = [...(record?.category ? ['category?: string'] : []), ...(record?.source_turn ? ['sourceTurn?: string'] : [])]
  if (extra.length) swap('export type MemoryFact = MemoryFactShape', `export type MemoryFact = MemoryFactShape & { ${extra.join('; ')} }`)
  if (m.supersession) swap("route: 'durable' | 'pending' | 'session' | 'dropped'", "route: 'durable' | 'pending' | 'session' | 'dropped' | 'duplicate'")
  if (m.feature) {
    // The whole memory follows one switch: while it is off nothing is shown to the model and nothing is kept.
    swap("  const flag = (setting: boolean | string): boolean => (typeof setting === 'string' ? ports.features?.featureOn(setting as never) === true : setting)\n", `  const flag = (setting: boolean | string): boolean => (typeof setting === 'string' ? ports.features?.featureOn(setting as never) === true : setting)\n  const enabled = (): boolean => ports.features?.featureOn(${str(m.feature)} as never) === true\n`)
    swap("Promise<SubmitOutcome> {\n", "Promise<SubmitOutcome> {\n      if (!enabled()) return { route: 'dropped' }\n")
    swap('async render(): Promise<RenderedFacts<MemoryFact>> {\n', "async render(): Promise<RenderedFacts<MemoryFact>> {\n      if (!enabled()) return { block: '', shown: [], droppedCount: 0 }\n")
  }
  if (m.project_scope) swap('  now?: () => Date\n}', '  /** The project the app is in; a fact of the design\'s project category belongs to it. Empty or absent: no project. */\n  project?: () => string\n  now?: () => Date\n}')
  if (record?.origin || record?.source_turn || m.project_scope) {
    const lines = [
      ...(record?.origin ? ["if (full.origin === undefined) full.origin = 'user'"] : []),
      ...(record?.source_turn ? ["if (full.sourceTurn === undefined && turn) full.sourceTurn = turn"] : []),
    ]
    swap("const full = { extractedAt: now(), ...candidate } as MemoryFact\n", `const full = { extractedAt: now(), ...candidate } as MemoryFact\n      ${lines.join('\n      ')}${lines.length ? '\n' : ''}`)
  }
  if (m.project_scope) {
    swap('      const fact = admitted.fact\n', `      const project = ports.project?.() ?? ''\n      const fact = admitted.fact.category === MEMORY.projectCategory && project ? { ...admitted.fact, project } : admitted.fact\n`)
    swap('const facts = mergeFacts(await list<MemoryFact>(\'durable\'), session)', 'const project = ports.project?.() ?? \'\'\n      const facts = mergeFacts(await list<MemoryFact>(\'durable\'), session).filter((f) => f.project === undefined || f.project === project)')
  }
  if (record?.category) swap("await ports.store.setSetting(key('pending'), [...(await list<MemoryFact>('pending')), fact])", "await ports.store.setSetting(key('pending'), [...(await list<MemoryFact>('pending')), { ...fact, category: fact.category ?? 'other' }])")
  if (m.supersession) {
    swap("      if (route === 'durable') await keep(fact, writer, turn)", `      if (route !== 'pending' && writer === 'in_turn' && fact.key) {
        // Restating a live value of the same key and project keeps it once.
        const same = sameKeyAs(fact)
        if ([...(await list<MemoryFact>('durable')), ...session].some((f) => !f.retiredAt && same(f) && f.text === fact.text)) return { route: 'duplicate', fact }
      }
      if (route === 'durable') await keep(fact, writer, turn)`)
    swap("    const next = facts.map((f) => plan.retired.find((r) => sameFact(r, f)) ?? f)", "    const next = facts.map((f) => plan.retired.find((r) => sameFact(r, f)) ?? f)\n    for (let i = session.length - 1; i >= 0; i--) if (sameKeyAs(fact)(session[i]!)) session.splice(i, 1)")
  }
  const flush = m.digest?.flush === true
  const staging = m.reviewer?.staging === true
  if (flush || staging) {
    const more = [...(!record?.category ? ['category?: string'] : []), ...(!record?.source_turn ? ['sourceTurn?: string'] : []), ...(staging ? ["proposedOp?: 'retire'", 'retireTargetId?: string', 'stagedBy?: string', 'verification?: string'] : [])]
    if (more.length) {
      if (core.includes('export type MemoryFact = MemoryFactShape & { ')) swap('export type MemoryFact = MemoryFactShape & { ', `export type MemoryFact = MemoryFactShape & { ${more.join('; ')}; `)
      else swap('export type MemoryFact = MemoryFactShape', `export type MemoryFact = MemoryFactShape & { ${more.join('; ')} }`)
    }
    swap('export interface MemoryPorts {', `/** How a cross-turn writer submits: the gate forced on (a digest flush), and fields a waiting fact carries (who staged it, what the verifier said). */\nexport interface SubmitOptions {\n  forceGate?: boolean\n  pendingExtras?: Partial<MemoryFact>\n}\n\n${staging ? '/** What a review staged: proposals waiting for a person, proposals kept for the session only, proposals refused, and whether a stop came first. */\nexport interface StageReviewerResult {\n  staged: number\n  sessionScoped: number\n  refused: number\n  aborted: boolean\n}\n\n' : ''}export interface MemoryPorts {`)
    swap('  now?: () => Date\n}', '  /** Whether a person switched memory writes off: no cross-turn writer writes then. */\n  isOff?: () => Promise<boolean>\n  now?: () => Date\n}')
    swap("async submit(candidate: MemoryCandidate, writer = 'in_turn', turn = ''): Promise<SubmitOutcome> {", "async submit(candidate: MemoryCandidate, writer = 'in_turn', turn = '', opts: SubmitOptions = {}): Promise<SubmitOutcome> {")
    swap('admitCandidate(full, flag(MEMORY.writeGate))', 'admitCandidate(full, opts.forceGate === true || flag(MEMORY.writeGate))')
    const plain = "(await list<MemoryFact>('pending')), fact])"
    const cat = "(await list<MemoryFact>('pending')), { ...fact, category: fact.category ?? 'other' }])"
    if (core.includes(plain)) swap(plain, "(await list<MemoryFact>('pending')), { ...fact, ...opts.pendingExtras }])")
    else swap(cat, "(await list<MemoryFact>('pending')), { ...fact, category: fact.category ?? 'other', ...opts.pendingExtras }])")
    const readers = [
      '    /** Facts a person declined, so a writer does not propose them again. */',
      "    rejected: () => list<MemoryFact>('rejected'),",
      '    /** Every lasting fact including the retired ones (what a writer checks a candidate against). */',
      "    allDurable: () => list<MemoryFact>('durable'),",
    ]
    swap('    /** The audit log, newest last; empty while the audit log is off. */', `${readers.join('\n')}\n${staging ? STAGE : ''}    /** The audit log, newest last; empty while the audit log is off. */`)
  }
  return core
}

/** The writers that act without being asked, over the memory: the session-edge digest, the flush before a fold, and the reviewer every N turns. */
function writersCode(code: Lines, m: NonNullable<AppDesign['memory']>): void {
  const digest = m.digest?.session_edge === true
  const flush = m.digest?.flush === true
  const staging = m.reviewer?.staging === true
  code.push('/** What the writers are given besides the memory: the model, where digests are kept, whether a person switched memory writes off, and the features. */')
  code.block('export interface MemoryWriterPorts {', () => {
    code.push('llm: ILLMClient', '/** The model to ask for (default: the client\'s own). */', 'model?: () => string | undefined', '/** Where the digests are kept. */', 'adapter: MemoryAdapter', 'features?: MemoryFeaturesLike', 'isOff?: () => Promise<boolean>', 'retentionDays?: () => number')
    if (staging) code.push('/** The conversation of a session, for the reviewer. */', 'transcript: (sessionId: string) => Promise<ChatMessage[]>', '/** The facts block last shown to the model: stripped from what the reviewer reads, so it cannot review its own words. */', 'injectedBlock: () => string', '/** Whether the verifier call runs (default yes). */', 'verify?: () => boolean')
  })
  code.blank()
  code.push('/** The writers of the design: each is off until its switch is on, and each fails open. */')
  code.block('export function createMemoryWriters(memory: Memory, ports: MemoryWriterPorts) {', () => {
    code.push('const layers = (): { digest: boolean; reviewer: boolean } => memoryLayers(ports.features)')
    const total = m.digest?.usage_total === true
    if (total) code.push('/** What the digest and flush calls cost so far. */', 'let spent = { inputTokens: 0, outputTokens: 0, costUsd: 0 }', 'const tally = (onUsage?: (usage: TokenUsage) => void) => (usage: TokenUsage): void => {', '  spent = { inputTokens: spent.inputTokens + usage.inputTokens, outputTokens: spent.outputTokens + usage.outputTokens, costUsd: spent.costUsd + (usage.costUsd ?? 0) }', '  onUsage?.(usage)', '}')
    if (digest) code.push('const digestDeps = { shorten: shortenMiddle, store: { ...(ports.retentionDays ? { retentionDays: ports.retentionDays } : {}) } }')
    if (staging) {
      code.push(
        'const reviewer = new FactMemoryReviewer<MemoryFact, StageReviewerResult>(',
        '  { isMemoryOff: async () => (await ports.isOff?.()) === true, getDurableFacts: () => memory.allDurable(), getInjectedBlock: ports.injectedBlock, stageReviewerOps: (sessionId, ops, durable, signal) => memory.stageReviewerOps(sessionId, ops as VerifiedReviewOp[], durable, signal) },',
        '  ports.llm, () => ports.model?.(), ports.transcript,',
        `  { every: () => ${m.reviewer!.every ?? 5}, ...(ports.verify ? { verifyEnabled: ports.verify } : {}) },`,
        ')',
      )
    }
    code.block('return {', () => {
      if (digest) {
        code.push(
          '/** The digest of a finished conversation: one bounded call, skipped without a user message or while memory writes are off, null on any failure (the earlier digest stays). Never touches the lasting facts. */',
        )
        code.block('async writeSessionDigest(sessionId: string, transcript: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<SessionDigest | null> {', () => {
          code.push(
            'if (!layers().digest) return null',
            "if (!transcript.some((x) => x.role === 'user')) return null",
            'if ((await ports.isOff?.()) === true) return null',
            'try {',
            '  const written = await writeDigest(ports.adapter, ports.llm, { sessionId, messages: transcript, extractFacts: false }, ports.model?.(), ' + (m.digest?.usage_total ? 'tally(onUsage)' : 'onUsage') + ', digestDeps)',
            '  return written?.digest ?? null',
            '} catch {',
            '  return null',
            '}',
          )
        }, '},')
        code.push('/** Ends the conversation\'s digest identity, so the next conversation under the same session id gets a digest of its own. Call after `writeSessionDigest`. */', 'endConversation: (sessionId: string): Promise<void> => endConversation(ports.adapter, sessionId),')
      }
      if (total) code.push('/** What the digest and flush calls cost since these writers were made. */', 'digestUsage: (): { inputTokens: number; outputTokens: number; costUsd: number } => ({ ...spent }),')
      if (flush) {
        code.push('/** With the messages a fold is about to drop: one call extracts candidate facts and a digest delta. The facts are judged with the gate forced on and wait for a person (never kept at once); returns how many were queued. Fails open. */')
        code.block('async flushBeforeCompaction(sessionId: string, older: ChatMessage[], onUsage?: (usage: TokenUsage) => void): Promise<number> {', () => {
          code.push(
            'if (!layers().digest) return 0',
            '// A summary made by an earlier fold was flushed when it was made.',
            'const messages = older.filter((x) => !x.content.startsWith(SUMMARY_HEADER))',
            "if (!messages.some((x) => x.role === 'user')) return 0",
            'if ((await ports.isOff?.()) === true) return 0',
            'try {',
            '  const written = await writeDigest(ports.adapter, ports.llm, { sessionId, messages, extractFacts: true }, ports.model?.(), ' + (m.digest?.usage_total ? 'tally(onUsage)' : 'onUsage') + ', digestDeps)',
            '  if (!written || written.facts.length === 0) return 0',
            '  const seen = new Set([...(await memory.pending()), ...(await memory.allDurable()), ...(await memory.rejected())].map((f) => f.text.trim().toLowerCase()))',
            '  let queued = 0',
            '  for (const candidate of written.facts) {',
            '    const decision = admitCandidate(candidate as MemoryFact, true)',
            "    if (decision.action === 'drop' || decision.action === 'session') continue",
            '    const text = decision.fact.text.trim()',
            '    if (!text || seen.has(text.toLowerCase())) continue',
            '    seen.add(text.toLowerCase())',
            "    const out = await memory.submit(candidate as MemoryCandidate, 'digest', sessionId, { forceGate: true })",
            "    if (out.route === 'pending' || out.route === 'durable') queued++",
            '  }',
            '  return queued',
            '} catch {',
            '  return 0',
            '}',
          )
        }, '},')
      }
      if (staging) {
        code.push('/** After a delivered reply: counts the turn and, every N turns without a memory write, starts a review in the background. Not awaited; the spend is reported to `onUsage`. */')
        code.block('reviewTurn(sessionId: string, wroteMemory: boolean, onUsage?: (usage: TokenUsage) => void): void {', () => {
          code.push('if (!layers().reviewer) return', 'if (!reviewer.trigger.noteTurn(sessionId, wroteMemory)) return', 'reviewer.start(sessionId, onUsage)')
        }, '},')
        code.push('/** A new turn began: a review in progress is stopped before it writes. */', 'abortReview: (): void => reviewer.abort(),', '/** Resolves when a review in progress has finished. */', 'settled: (): Promise<void> => reviewer.settled(),')
        code.push('/** The end of a session: one last review, awaited (the transcript is about to go), then the counter is reset. */')
        code.block('async endSession(sessionId: string, onUsage?: (usage: TokenUsage) => void): Promise<void> {', () => {
          code.push('if (layers().reviewer) {', '  reviewer.abort()', '  await reviewer.runNow(sessionId, onUsage)', '}', 'reviewer.trigger.reset(sessionId)')
        }, '},')
      }
    }, '}')
  })
  code.blank()
  code.push('export type MemoryWriters = ReturnType<typeof createMemoryWriters>', '')
}

export function memoryFile(d: Pick<AppDesign, 'memory' | 'features'>, header: string): string {
  const m = d.memory!
  const code = new Lines()
  const hasSwitch = d.features?.some((f) => f.kind === 'switch') === true
  const hasMode = d.features?.some((f) => f.kind === 'mode') === true
  const on = (v: boolean | string | undefined): string => (typeof v === 'string' ? str(v) : String(v ?? false))
  code.push(`/** What the design says about memory: ${oneLine('where it is kept, who may write a lasting fact, the gate, the budget and the audit log')}. */`)
  code.block('export const MEMORY = {', () => {
    code.push(`store: ${str(m.store)},`, `writeMode: ${str(m.write_mode ?? 'staged')} as MemoryWriteMode,`, `writeModeFeature: ${m.write_mode_feature ? str(m.write_mode_feature) : 'undefined'} as string | undefined,`, `writeGate: ${on(m.write_gate)} as boolean | string,`, `budgetChars: ${m.budget_chars ?? 4000},`, `auditLog: ${on(m.audit_log)} as boolean | string,`, ...(m.project_scope ? [`projectCategory: ${str(m.project_scope.category)},`] : []))
  }, '}')
  code.blank()
  code.push('/** Only what memory reads of the features. */', 'interface MemoryFeaturesLike {', `  featureOn(id: ${hasSwitch ? 'SwitchId' : 'never'}): boolean`, `  featureMode(id: ${hasMode ? 'ModeId' : 'never'}): string`, '}', '')
  code.push(coreFor(m), '')
  if (m.digest || m.reviewer) {
    code.push('/** The layers that write memory without being asked, and whether their switches are on. Off unless a person turned them on. */')
    code.block('export function memoryLayers(features?: MemoryFeaturesLike): { digest: boolean; reviewer: boolean } {', () => {
      code.push(`return { digest: ${m.digest ? `features?.featureOn(${str(m.digest.feature)} as never) === true` : 'false'}, reviewer: ${m.reviewer ? `features?.featureOn(${str(m.reviewer.feature)} as never) === true` : 'false'} }`)
    })
    code.blank()
  }
  if (m.digest) code.push('/** The store of session digests, written at the end of a conversation when the digest switch is on. */', 'export const createMemoryDigests = (adapter: MemoryAdapter): DigestStore => new DigestStore(adapter)', '')
  if (m.reviewer) code.push(`/** Counts turns and says when the reviewer is due (every ${m.reviewer.every ?? 5} turns without a memory write). */`, `export const createMemoryReviewTrigger = (): FactReviewTrigger => new FactReviewTrigger(() => ${m.reviewer.every ?? 5})`, '')
  if (m.digest?.session_edge || m.reviewer?.staging) writersCode(code, m)
  return assemble(header, code.toString(), [
    value(RT, 'admitCandidate'), value(RT, 'appendAuditEntries'), value(RT, 'commitDurable'), value(RT, 'factId'), value(RT, 'mergeFacts'), value(RT, 'planSupersession'), value(RT, 'renderFactsBlock'), value(RT, 'resolveMemoryWriteMode'),
    value(RT, 'resolveWriteRoute'), value(RT, 'sameFact'), value(RT, 'sameKeyAs'), value(RT, 'DigestStore'), value(RT, 'FactMemoryReviewer'), { module: RT, name: 'FactReviewTrigger' },
    value(RT, 'writeDigest'), value(RT, 'endConversation'), value(RT, 'shortenMiddle'), value(RT, 'SUMMARY_HEADER'),
    type(RT, 'ChatMessage'), type(RT, 'ILLMClient'), type(RT, 'TokenUsage'), type(RT, 'SessionDigest'), type(RT, 'VerifiedReviewOp'),
    type(RT, 'AuditDraftOf'), type(RT, 'AuditEntryOf'), type(RT, 'FactStorePort'), type(RT, 'MemoryAdapter'), type(RT, 'MemoryFactShape'), type(RT, 'MemoryWriteMode'), type(RT, 'RenderedFacts'), type(RT, 'SettingsStore'),
    type('./features.js', 'SwitchId'), type('./features.js', 'ModeId'),
  ])
}

export function memoryTestFile(d: Pick<AppDesign, 'memory' | 'features'>, header: string): string {
  const m = d.memory!
  const code = new Lines()
  const gate = m.write_gate
  const audit = m.audit_log
  const switches = [...(typeof audit === 'string' ? [audit] : []), ...(m.feature ? [m.feature] : [])]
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
        `  await memory.submit({ text: 'Dislikes mornings', source: 'model_inferred', durable: true, confidence: 'high'${gate === true ? ', judgement: judged' : ''} }, 'digest')`,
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
    if (m.feature) {
      code.blank()
      code.block(`it(${str(`while the feature "${m.feature}" is off nothing is shown to the model and nothing is kept`)}, async () => {`, () => {
        code.push(
          'const off = createMemory({ store: createMemorySettingsStore(), features: { ...stub, featureOn: () => false } as never })',
          "expect((await off.submit(user('I live in Lisbon'))).route).toBe('dropped')",
          'expect(await off.facts()).toEqual([])',
          'expect(await off.pending()).toEqual([])',
          "expect((await off.render()).block).toBe('')",
        )
      }, '})')
    }
    const rec = m.record
    if (rec?.category || rec?.origin || rec?.source_turn) {
      code.blank()
      code.block("it('a fact carries the fields the design asks for', async () => {", () => {
        code.push(
          'const memory = createMemory({ store: createMemorySettingsStore(), features })',
          `await memory.submit(user('Lives in Lisbon', { category: 'location' }), 'in_turn', 'turn:s1')`,
          'const [fact] = await memory.facts()',
          ...(rec.category ? ["expect(fact!.category).toBe('location')"] : []),
          ...(rec.origin ? ["expect(fact!.origin).toBe('user')"] : []),
          ...(rec.source_turn ? ["expect(fact!.sourceTurn).toBe('turn:s1')"] : []),
          ...(rec.category ? ["await memory.submit({ text: 'Maybe a vegetarian', source: 'model_inferred', durable: true, confidence: 'medium', judgement: judged })", "expect((await memory.pending())[0]!.category).toBe('other')"] : []),
        )
      }, '})')
    }
    if (m.project_scope) {
      const cat = str(m.project_scope.category)
      code.blank()
      code.block("it('a fact of the project category belongs to the current project, and the model is shown only the global facts and those of the current project', async () => {", () => {
        code.push(
          "let project = 'alpha'",
          'const memory = createMemory({ store: createMemorySettingsStore(), features, project: () => project })',
          `await memory.submit(user('Uses the alpha stack', { category: ${cat} }))`,
          "await memory.submit(user('Lives in Lisbon', { category: 'location' }))",
          "expect((await memory.facts()).map((f) => [f.text, f.project])).toEqual([['Uses the alpha stack', 'alpha'], ['Lives in Lisbon', undefined]])",
          "expect((await memory.render()).block).toContain('alpha stack')",
          "project = 'beta'",
          "const other = (await memory.render()).block",
          "expect(other).toContain('Lisbon')",
          "expect(other).not.toContain('alpha stack')",
        )
      }, '})')
    }
    if (m.supersession) {
      code.blank()
      code.block("it('in a turn, restating a live value of a key is kept once, and a value that waits for a person retires nothing', async () => {", () => {
        code.push(
          'const memory = createMemory({ store: createMemorySettingsStore(), features })',
          "const stated = (text: string, confidence: 'high' | 'medium') => ({ text, source: 'model_inferred' as const, durable: true, confidence, key: 'home', judgement: judged })",
          "expect((await memory.submit(stated('Lives in Lisbon', 'high'))).route).toBe(" + (m.write_mode === 'user_only' && !m.write_mode_feature ? "'pending'" : "'durable'") + ")",
          "if ((await memory.facts()).length === 1) {",
          "  expect((await memory.submit(stated('Lives in Lisbon', 'high'))).route).toBe('duplicate')",
          "  expect((await memory.submit(stated('Lives in Porto', 'medium'))).route).toBe('pending')",
          "  expect((await memory.facts()).map((f) => f.text)).toEqual(['Lives in Lisbon'])",
          "}",
        )
      }, '})')
    }
    if (m.digest || m.reviewer) {
      code.blank()
      code.block("it('the digest and the reviewer are off until their switches are on', () => {", () => {
        code.push('expect(memoryLayers(features)).toEqual({ digest: false, reviewer: false })')
        if (m.digest) code.push('expect(createMemoryDigests(new InMemoryAdapter())).toBeInstanceOf(DigestStore)')
        if (m.reviewer) code.push(`const trigger = createMemoryReviewTrigger()`, `for (let i = 1; i < ${m.reviewer.every ?? 5}; i++) expect(trigger.noteTurn('s', false)).toBe(false)`, "expect(trigger.noteTurn('s', false)).toBe(true)")
      }, '})')
    if (m.digest?.session_edge || m.reviewer?.staging) {
      code.blank()
      code.block("it('the writers make no model call while their switches are off', async () => {", () => {
        code.push(
          "const llm = { callChat: async function* () { yield '' }, callChatSync: async () => '', callChatStructured: async () => { throw new Error('no model call expected') } } as never",
          'const writers = createMemoryWriters(createMemory({ store: createMemorySettingsStore(), features }), { llm, adapter: new InMemoryAdapter(), features' + (m.reviewer?.staging ? ", transcript: async () => [], injectedBlock: () => ''" : '') + ' })',
          ...(m.digest?.session_edge ? ["expect(await writers.writeSessionDigest('s', [{ role: 'user', content: 'hello' }])).toBeNull()"] : []),
          ...(m.digest?.flush ? ["expect(await writers.flushBeforeCompaction('s', [{ role: 'user', content: 'hello' }])).toBe(0)"] : []),
          ...(m.reviewer?.staging ? ["writers.reviewTurn('s', false)", 'await writers.settled()', "await writers.endSession('s')"] : []),
        )
      }, '})')
    }
    }
  }, '})')
  const imports = [
    value('../src/memory.js', 'createMemory'), value('../src/memory.js', 'MEMORY'), value('../src/memory.js', 'memoryLayers'), value('../src/memory.js', 'createMemoryDigests'), value('../src/memory.js', 'createMemoryReviewTrigger'), value('../src/memory.js', 'createMemoryWriters'),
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
