// What the options of a design's `turn` add to the generated turn (src/turn.ts): the classifier's declared judgements and notes, the gate's
// options, the system blocks, the audit's richer inputs, and the guard around the turn (spend check, stop, usage, correction retry, next steps).
// A turn that uses none of them is written exactly as before: every function here gives nothing for it.
import type { AppDesign, DesignTurn } from '@buildaharness/flow-spec/design'
import { lit } from './section-support.js'
import { Lines, pascal, prop, str, upperSnake } from './text.js'

type Turns = AppDesign['turn']

const any = (turns: Turns, test: (t: DesignTurn) => boolean): boolean => Object.values(turns ?? {}).some(test)

/** The judgements the classifier declares, in order. */
export const judgementsOf = (t: DesignTurn) => t.classifier?.judgements ?? []
export const hasJudgements = (t: DesignTurn): boolean => judgementsOf(t).length > 0
/** Whether the turn tells the classifier something about the session (a note, or judgements that read whether a plan is active). */
export const hasContextState = (t: DesignTurn): boolean => hasJudgements(t) || (t.classifier?.context?.length ?? 0) > 0
export const hasGuard = (t: DesignTurn): boolean => t.guard !== undefined && Object.keys(t.guard).length > 0

/** Features the turn reads through its `features` port. */
export function featureRefs(t: DesignTurn): string[] {
  const out: string[] = []
  if (t.audit?.feature) out.push(t.audit.feature)
  if (t.gate?.ambiguity?.feature) out.push(t.gate.ambiguity.feature)
  if (typeof t.gate?.skip_permissions === 'string') out.push(t.gate.skip_permissions)
  if (t.guard?.next_steps) out.push(t.guard.next_steps)
  if (t.guard?.history?.semantic) out.push(t.guard.history.semantic)
  return [...new Set(out)]
}

/** The shared types of the file, with what the options of any turn add to them. Unchanged for a design that uses none. */
export function coreFor(core: string, turns: Turns): string {
  let out = core
  const swap = (from: string, to: string): void => {
    if (!out.includes(from)) throw new Error(`emit-turn-options: the core text has no ${JSON.stringify(from)}`)
    out = out.replace(from, to)
  }
  if (any(turns, hasJudgements)) swap('  facts?: ClassifiedFact[]\n}', '  facts?: ClassifiedFact[]\n  /** The other judgements the classifier answered, by id (see the design\'s `classifier.judgements`). */\n  judgements?: Record<string, unknown>\n}')
  if (any(turns, (t) => t.classifier?.fact_keys === true)) swap('  category?: string\n  containsSecret?: boolean', '  category?: string\n  /** A short stable name for a single-valued attribute: a later value replaces this one. */\n  key?: string\n  containsSecret?: boolean')
  if (any(turns, (t) => t.classifier?.fact_evidence === true)) swap('  containsSecret?: boolean', "  /** The person's own words the fact rests on. */\n  evidence?: string\n  /** The fact restated with a secret removed (empty when the claim is the secret). */\n  redactedText?: string\n  containsSecret?: boolean")
  if (any(turns, (t) => t.steering !== undefined)) {
    swap('  goals?: GoalGraphView\n', '  goals?: GoalGraphView\n  /** The goal this turn\'s work belongs to, when the turn found one. */\n  goalThreadId?: string\n')
  }
  // The messages a loop is given are built only for a turn that has a loop stage: a turn of app stages alone would leave the helper unused.
  if (!any(turns, (t) => t.stages.some((s) => s.use.startsWith('loop:')))) out = out.replace(/\n\nconst messagesOf = [^\n]*$/, '')
  const input: string[] = []
  if (any(turns, (t) => t.gate?.remember === true)) input.push('  /** The person said yes and asked not to be asked again for this message at this risk. */', '  rememberApproval?: boolean')
  if (any(turns, (t) => t.audit?.rich_inputs === true)) {
    input.push(
      '  /** For each recorded write, what it changed (the audit checks the reply against it). */',
      '  actionDetails?: string[]',
      '  /** What the system recorded in earlier turns of the session. */',
      '  earlierActions?: string[]',
      '  /** The start and end of the output of recent commands. */',
      '  recentCommandOutputs?: { command: string; output: string }[]',
      '  /** Files, directories and pages read in earlier turns of the session. */',
      '  earlierSourcesRead?: string[]',
      '  /** The assistant already learned that it has no network access. */',
      '  lookupUnavailable?: boolean',
    )
  }
  if (input.length) swap('  inherited?: Classification\n}', `  inherited?: Classification\n${input.join('\n')}\n}`)
  const result: string[] = []
  if (any(turns, (t) => t.guard?.usage === true)) {
    result.push('  /** The usage of every model call of the turn, added up. */', '  usage?: TokenUsage')
    swap('export type LoopRunner = (messages: ChatMessage[], context: { risk?: IntentRiskLevel }) => Promise<TurnLoopResult>', 'export type LoopRunner = (messages: ChatMessage[], context: { risk?: IntentRiskLevel; onUsage?: (usage: TokenUsage) => void }) => Promise<TurnLoopResult>')
  }
  if (any(turns, (t) => t.steering !== undefined)) {
    result.push('  /** The messages sent while the turn ran that it took in as notes, in the order it took them. */', '  absorbed?: string[]')
    swap('context: { risk?: IntentRiskLevel', 'context: { steering?: SteeringRun; risk?: IntentRiskLevel')
  }
  if (any(turns, (t) => t.grounding !== undefined)) {
    result.push('  /** The reply compared with what the tools returned. */', '  grounding?: GroundingResult')
    swap('  notice?: string\n  audit?: ReplyAudit\n}\n\n/** A stage the app writes', '  notice?: string\n  audit?: ReplyAudit\n  grounding?: GroundingResult\n}\n\n/** A stage the app writes')
  }
  if (any(turns, (t) => t.guard?.next_steps !== undefined)) result.push('  /** Up to three things the person could ask for next. */', '  nextSteps?: NextStepSuggestion[]')
  if (result.length) swap('  audit?: ReplyAudit\n}\n\n/** What one message is', `  audit?: ReplyAudit\n${result.join('\n')}\n}\n\n/** What one message is`)
  return out
}

// -- the classifier ---------------------------------------------------------------------------------------------------------------

/** The declarations the classifier needs besides its schema: the judgements, the notes, and the state the notes and the judgements read. */
export function classifierDeclarations(code: Lines, C: string, N: string, turn: DesignTurn, has: (u: string) => boolean): void {
  const c = turn.classifier!
  if (c.judgements?.length) {
    code.push('/** The other judgements of the classifier\'s answer, read by `readJudgements` (the design\'s `classifier.judgements`). */')
    code.block(`const ${C}_JUDGEMENTS: JudgementSpec[] = [`, () => {
      for (const j of c.judgements!) {
        const parts = [`id: ${str(j.id)}`, `kind: ${str(j.kind)}`]
        if (j.help !== undefined) parts.push(`help: ${str(j.help)}`)
        if (j.required) parts.push('required: true')
        if (j.lenient) parts.push('lenient: true')
        if (j.optional) parts.push('optional: true')
        if (j.fields) parts.push(`fields: ${lit(j.fields)}`)
        if (j.when) parts.push(`when: ${lit(j.when)}`)
        if (j.choices) parts.push(`choices: ${lit(j.choices)}`)
        if (j.fallback !== undefined) parts.push(`fallback: ${lit(j.fallback)}`)
        if (j.limit !== undefined) parts.push(`limit: ${j.limit}`)
        if (j.of !== undefined) parts.push(`of: ${str(j.of)}`)
        code.push(`{ ${parts.join(', ')} },`)
      }
    }, ']')
    code.push(`const ${C}_JUDGED = judgementSchema(${C}_JUDGEMENTS)`, '')
  }
  if (c.context?.length) {
    code.push('/** What the classifier is told about the session after its instructions, in order (the design\'s `classifier.context`). */')
    code.block(`const ${C}_CONTEXT: IntentContextNote[] = [`, () => {
      for (const n of c.context!) {
        const parts = [`id: ${str(n.id)}`, `source: ${str(n.source)}`]
        if (n.active !== undefined) parts.push(`active: ${str(n.active)}`)
        if (n.inactive !== undefined) parts.push(`inactive: ${str(n.inactive)}`)
        if (n.lead !== undefined) parts.push(`lead: ${str(n.lead)}`)
        if (n.tail !== undefined) parts.push(`tail: ${str(n.tail)}`)
        code.push(`{ ${parts.join(', ')} },`)
      }
    }, ']')
    code.blank()
  }
  if (hasContextState(turn)) {
    const standing = c.constraints !== undefined || c.context?.some((n) => n.source === 'standing_constraints') === true
    const keys = c.context?.some((n) => n.source === 'known_fact_keys') === true
    code.push('/** What the session already holds, as the classifier is shown it. */')
    code.block(`async function ${C}_STATE(${standing || keys || has('plans') ? '' : '_'}ports: ${N}TurnPorts, ${standing || has('plans') ? '' : '_'}sessionId: string): Promise<IntentContextState> {`, () => {
      if (has('plans')) code.push('const plan = await ports.plans.status(sessionId)')
      if (standing) code.push('const standingConstraints = ports.constraints ? await ports.constraints.get(sessionId) : undefined')
      if (keys) code.push('const knownFactKeys = (await ports.memory.facts()).flatMap((f) => (f.key ? [{ key: f.key, text: f.text }] : []))')
      code.push(`return { hasActivePlan: ${has('plans') ? "plan?.plan.mode === 'active'" : 'false'}${standing ? ', ...(standingConstraints ? { standingConstraints } : {})' : ''}${keys ? ', knownFactKeys' : ''} }`)
    })
    code.blank()
  }
}

export const schemaJudged = (C: string, t: DesignTurn): { props: string; required: string } => (hasJudgements(t) ? { props: `, ...${C}_JUDGED.properties`, required: `, ...${C}_JUDGED.required` } : { props: '', required: '' })

/** The answer of a failed classification, besides its risk. */
export const failSafeJudged = (C: string, t: DesignTurn): string => (hasJudgements(t) ? `, judgements: failSafeJudgements(${C}_JUDGEMENTS)` : '')

// -- the gate ---------------------------------------------------------------------------------------------------------------------

/** The `gate` stage when the turn declares gate options. */
export function gateStage(code: Lines, turn: DesignTurn): void {
  const g = turn.gate!
  const bulk = g.bulk_reminders !== undefined ? `, isBulkReminderRequest: c.judgements?.[${str(g.bulk_reminders)}] === true` : ''
  code.push(
    '// Decided on the risk level and the declared flags alone, never on the model\'s own `requiresApproval`: a failed classification (UNKNOWN), a HIGH risk',
    '// and (when declared) a request for several reminders wait for a person.',
    'const c = s.classification',
    'if (!c) return proceedTurn()',
    `const gate = evaluateMessageGate({ riskLevel: c.riskLevel${bulk} })`,
    'const approved = s.input.approved === true',
  )
  const skip = typeof g.skip_permissions === 'string' ? `ports.features?.featureOn(${str(g.skip_permissions)} as never) === true` : g.skip_permissions === true ? 'ports.skipPermissions?.() === true' : 'false'
  code.push(`const skip = ${skip}`)
  if (g.remember) code.push('const scope = canRememberApproval(c.riskLevel) ? scopeOfMessage(c.riskLevel, s.input.message) : undefined')
  const a = g.ambiguity
  if (a) {
    const asked = a.feature ? `gate.decision === 'REQUIRE_APPROVAL' || (ports.features?.featureOn(${str(a.feature)} as never) === true && (c.riskLevel === 'MEDIUM' || c.riskLevel === 'HIGH'))` : "gate.decision === 'REQUIRE_APPROVAL'"
    code.block(`if (!approved && !skip && c.riskLevel !== 'UNKNOWN' && (${asked})) {`, () => {
      code.push(
        `const check = await checkAmbiguity({ client: ports.llm, prompt: ${str(a.prompt)}, message: s.input.message, recent: s.input.history ?? [], ${a.context_turns !== undefined ? `contextTurns: ${a.context_turns}, ` : ''}${'...(ports.onUsage ? { onUsage: ports.onUsage } : {})'} })`,
        "if (check.ambiguous) return finishTurn({ status: 'ok', reply: check.question, classification: c })",
      )
    })
  }
  if (g.remember) code.push("if (gate.decision === 'REQUIRE_APPROVAL' && approved && s.input.rememberApproval === true) ports.approvals?.remember(scope)")
  code.push(`if (gate.decision === 'REQUIRE_APPROVAL' && !approved && !skip${g.remember ? ' && ports.approvals?.covers(scope) !== true' : ''}) return finishTurn({ status: 'needs_approval', reason: c.riskReason, classification: c })`, 'return proceedTurn()')
}

// -- the memory stage: constraints and the system blocks --------------------------------------------------------------------------

/** What the `memory` stage does with the classifier's constraint judgements, before the blocks are built. */
export function constraintCode(code: Lines, turn: DesignTurn): void {
  const k = turn.classifier?.constraints
  if (!k) return
  code.push(
    'if (ports.constraints && s.classification?.judgements) {',
    `  const judged = s.classification.judgements`,
    `  const next = applyConstraintJudgements(await ports.constraints.get(s.input.sessionId), { stated: judged[${str(k.stated)}] as string[] | undefined, ${k.lasting ? `lasting: judged[${str(k.lasting)}] as number[] | undefined, ` : ''}${k.lifted ? `lifted: judged[${str(k.lifted)}] as number[] | undefined, ` : ''}}${k.max !== undefined ? `, ${k.max}` : ''})`,
    '  if (next) await ports.constraints.set(s.input.sessionId, next)',
    '}',
  )
}

/** The expression that builds the text the model is told besides the loop's instructions. */
export function blocksExpression(turn: DesignTurn): string {
  const items = turn.system_blocks!.map((b) => {
    if (b.use === 'facts') return '(await ports.memory.render()).block'
    if (b.use === 'recall') return "(await ports.blocks?.recall?.()) === true ? RECALL_POINTER_LINE : ''"
    if (b.use === 'reminders') return `reminderListBlock({ lead: ${str(b.lead!)}, items: (await ports.blocks?.reminders?.()) ?? []${b.tail !== undefined ? `, tail: ${str(b.tail)}` : ''}${b.limit !== undefined ? `, limit: ${b.limit}` : ''} })`
    if (b.use === 'memory_state') return `flagBlock((await ports.blocks?.memoryOn?.()) !== false, { on: ${str(b.on!)}${b.off !== undefined ? `, off: ${str(b.off)}` : ''} })`
    if (b.use === 'writer') return "(await ports.blocks?.writer?.(s.input.message)) ?? ''"
    return `listBlock({ lead: ${str(b.lead!)}, items: ports.constraints ? await ports.constraints.get(s.input.sessionId) : []${b.tail !== undefined ? `, tail: ${str(b.tail)}` : ''} })`
  })
  return `composeSystemText('', [${items.join(', ')}])`
}

/** The ports the options add to the turn's ports. */
export function optionPorts(code: Lines, turn: DesignTurn): void {
  const standing = turn.classifier?.constraints !== undefined || turn.classifier?.context?.some((n) => n.source === 'standing_constraints') === true || turn.system_blocks?.some((b) => b.use === 'standing') === true
  if (standing) code.push('/** Where the rules the person gave are kept for the session. */', 'constraints?: { get(sessionId: string): Promise<string[]>; set(sessionId: string, list: string[]): Promise<void> }')
  if (turn.system_blocks) {
    const u = new Set(turn.system_blocks.map((b) => b.use))
    const parts: string[] = []
    if (u.has('recall')) parts.push('recall?: () => Promise<boolean>')
    if (u.has('reminders')) parts.push('reminders?: () => Promise<string[]>')
    if (u.has('memory_state')) parts.push('memoryOn?: () => Promise<boolean>')
    if (u.has('writer')) parts.push('writer?: (message: string) => Promise<string>')
    if (parts.length) code.push('/** What the app knows that the blocks tell the model: whether digests exist, the reminders, whether memory writes are on, a writing task\'s state. */', `blocks?: { ${parts.join('; ')} }`)
  }
  if (turn.gate?.remember) code.push('/** The "don\'t ask again" answers of the session. */', 'approvals?: Pick<ApprovalMemory, \'covers\' | \'remember\'>')
  if (turn.gate?.skip_permissions === true) code.push('/** Whether every message may go through the gate. */', 'skipPermissions?: () => boolean')
}

// -- the audit ---------------------------------------------------------------------------------------------------------------------

export function auditInput(turn: DesignTurn): string {
  if (!turn.audit?.rich_inputs) return '{ userMessage: s.input.message, reply: s.reply, actions, sourcesRead: s.sources.map((x) => x.tool), lookupUnavailable: false }'
  return '{ userMessage: s.input.message, reply: s.reply, actions, ...(s.input.actionDetails ? { actionDetails: s.input.actionDetails } : {}), ...(s.input.earlierActions ? { earlierActions: s.input.earlierActions } : {}), ...(s.input.recentCommandOutputs ? { recentCommandOutputs: s.input.recentCommandOutputs } : {}), sourcesRead: describeSourcesRead(s.sources), ...(s.input.earlierSourcesRead ? { earlierSourcesRead: s.input.earlierSourcesRead } : {}), lookupUnavailable: s.input.lookupUnavailable === true }'
}

// -- the guard ---------------------------------------------------------------------------------------------------------------------

/** The function that runs a turn inside its guard: spend check, stop, usage, correction retry, next steps. */
export function guardCode(code: Lines, name: string, turn: DesignTurn): void {
  const k = turn.guard!
  const N = pascal(name)
  const C = upperSnake(name)
  code.push(`/** What the app gives the guard around the turn \`${name}\`. */`)
  code.block(`export interface ${N}GuardPorts {`, () => {
    if (k.before) code.push('/** The spend ceiling: whether a new turn may start. Not asked for a turn that only continues one that passed. */', 'admit?: (sessionId: string) => Promise<TurnAdmission>')
    if (k.usage) code.push('/** Records what a finished turn cost (the ledger the ceiling reads). */', 'record?: (sessionId: string, usage: TokenUsage | undefined) => Promise<void>')
    if (k.abort) code.push('/** The stop of the app\'s turns; wrap the model with `gateLlmClient(llm, guard.gate)` so a stopped turn\'s later calls are refused. */', 'guard?: TurnGuard')
    if (k.history) {
      code.push('/** Where the conversation is kept: loaded at the start of a turn, and every finished exchange is added to it. */', "history?: { load(sessionId: string): Promise<ChatMessage[]>; save(sessionId: string, messages: ChatMessage[]): Promise<void> }")
      if (k.history.semantic) code.push('/** Writes the summary of the part of a long conversation that is folded (nothing or a failure: each message is cut to a preview instead). */', 'summarize?: (older: ChatMessage[]) => Promise<string | null>')
      if (k.history.summarizer) code.push('/** The model of the summary call (default: the client\'s own). */', 'summaryModel?: () => string | undefined')
      if (k.history.flush) code.push('/** Called with exactly the messages a fold is about to drop, before they are (the memory\'s flush). A throw never stops the fold. */', 'flush?: (sessionId: string, older: ChatMessage[]) => Promise<unknown>')
    }
    if (k.review) code.push('/** After a delivered reply: the memory reviewer counts the turn (not awaited; a throw is ignored). */', 'review?: (sessionId: string, result: TurnResult, input: GuardedInput) => void')
    if (k.next_steps) code.push('/** What the next-step proposal is shown besides the turn itself (the goals and the conversation). */', 'nextStepContext?: (sessionId: string, input: GuardedInput) => Promise<NextStepContext>')
    if (k.retry && turn.audit?.rich_inputs) code.push('/** What the correction is given besides the nudge: the record as it is after the flagged turn (what it did and read). */', 'retryInput?: (input: GuardedInput, result: TurnResult) => Promise<Partial<TurnInput>>')
    code.push('/** Called with an error the turn throws, before it is rethrown. */', 'onError?: (err: unknown) => void')
  })
  code.blank()
  if (k.history) {
    const h = k.history
    code.push('/** When the conversation is folded and how much stays (the design\'s `guard.history`). */')
    code.push(`const ${C}_COMPACTION: CompactionLimits = { maxMessages: ${h.max_messages ?? 40}, maxChars: ${h.max_chars ?? 20000}, keepRecent: ${h.keep_recent ?? 10}, previewChars: ${h.preview_chars ?? 200}, maxSummaryChars: ${h.max_summary_chars ?? 8000} }`, '')
    if (h.action_record) code.push('/** The record of what the system carried out, kept in the stored reply: the system writes it, never the model. */', `const ${C}_RECORD = createActionRecordFormat(${str(h.action_record.marker)})`, '')
  }
  code.push(`/** A turn input with what the guard reads: the stop signal and whether this turn corrects the reply of the one before it. */`)
  code.block('export interface GuardedInput extends TurnInput {', () => {
    if (k.abort) code.push('signal?: AbortSignal')
    if (k.retry) code.push('/** This turn is the automatic correction of a flagged reply: it is not checked against the spend ceiling, nor stopped by a signal of its own. */', 'auditRetry?: boolean')
    code.push('/** This turn only continues one that already passed (the answer to a held action): not checked against the spend ceiling, and no new correction budget. */', 'continues?: boolean')
  })
  code.blank()
  code.push(`/** The turn \`${name}\` with its guard. One per app: it holds the stop and the correction budget. */`)
  code.block(`export function create${N}Turn(guardPorts: ${N}GuardPorts = {}) {`, () => {
    if (k.abort) code.push('const turnGuard = guardPorts.guard ?? createTurnGuard()')
    if (k.retry) code.push(`const budget = createRetryBudget(${k.retry.max}, ${k.retry.initial ?? k.retry.max})`)
    code.push(`const again: readonly (keyof ReplyAudit)[] = ${lit(k.retry?.again ?? [])}`, 'void again')
    code.block(`async function run(input: GuardedInput, ports: ${N}TurnPorts): Promise<TurnResult> {`, () => {
      code.push(`const isRetry = ${k.retry ? 'input.auditRetry === true' : 'false'}`, 'const exempt = isRetry || input.continues === true')
      if (k.retry) code.push('if (!exempt && input.approved !== true) budget.reset()')
      if (k.before) code.block('if (!exempt) {', () => {
        code.push('const admission = await admitTurn({ exempt, check: async () => (guardPorts.admit ? guardPorts.admit(input.sessionId) : { allowed: true }) })', "if (!admission.allowed) return { status: 'escalated', ...(admission.reason !== undefined ? { reason: admission.reason } : {}) }")
      })
      const body = (): void => {
        if (k.usage) code.push('const spent = createUsageAccumulator()', `const wired: ${N}TurnPorts = { ...ports, onUsage: (u) => { spent.add(u); ports.onUsage?.(u) } }`)
        else code.push(`const wired: ${N}TurnPorts = ports`)
        if (k.history) {
          const semantic = k.history.semantic ? `ports.features?.featureOn(${str(k.history.semantic)} as never) === true && ${k.history.summarizer ? 'summarize' : 'guardPorts.summarize'} ? await compactTranscriptSemantic(stored, ${k.history.summarizer ? 'summarize' : 'guardPorts.summarize'}, ${C}_COMPACTION) : ` : ''
          code.push(
            'const stored = guardPorts.history ? await guardPorts.history.load(input.sessionId) : (input.history ?? [])',
            ...(k.history.flush ? [`const about = messagesAboutToBeCompacted(stored, ${C}_COMPACTION)`, 'if (about && guardPorts.flush) {', '  try {', '    await guardPorts.flush(input.sessionId, about)', '  } catch {', '    /* the fold goes on */', '  }', '}'] : []),
            ...(k.history.summarizer ? ['const summarize = guardPorts.summarize ?? createSemanticSummarizer(ports.llm, () => ({ model: guardPorts.summaryModel?.(), onUsage: wired.onUsage }))'] : []),
            `const folded = ${semantic}compactTranscript(stored, ${C}_COMPACTION)`,
            'if (folded.compacted) await guardPorts.history?.save(input.sessionId, folded.transcript)',
            'const conversation = folded.transcript',
          )
        }
        const started = k.abort ? 'await start(() => run' + N + 'Turn(turnInput, wired))' : `await run${N}Turn(turnInput, wired)`
        code.push(`const turnInput: TurnInput = { ...input, ${k.history ? 'history: conversation, ' : ''}...(isRetry ? { approved: true } : {}) }`, `const ran = ${started}`, 'let result: TurnResult = ran.result')
        if (k.history) code.push(`if (result.status === 'ok' && result.reply !== undefined) await guardPorts.history?.save(input.sessionId, [...conversation, ...(isRetry ? [] : [{ role: 'user' as const, content: input.message }]), { role: 'assistant' as const, content: ${k.history.action_record ? `${C}_RECORD.strip(result.reply) + ${C}_RECORD.suffix(input.actions ?? [])` : 'result.reply'} }])`)
        if (k.history?.action_record?.notice !== undefined) code.push(`if (result.reply !== undefined && ${C}_RECORD.contains(result.reply)) result = { ...result, reply: ${C}_RECORD.strip(result.reply), notice: ${str(k.history.action_record.notice)} }`)
        if (k.usage) code.push('const total = spent.total()', 'if (total) result = { ...result, usage: total }')
        if (k.retry) {
          code.block("if (result.status === 'ok' && result.audit && result.reply !== undefined) {", () => {
            code.push(
              'const recorded = input.actions ?? []',
              'const audit = result.audit',
              'const earns = mayRetry({ isCorrection: isRetry, retryAgain: again.some((key) => audit[key] === true), remaining: budget.remaining() })',
              'const nudge = earns ? auditRetryNudge(audit, recorded, input.message) : undefined',
            )
            code.block('if (nudge) {', () => {
              code.push('budget.take()')
              if (k.usage) code.push('await guardPorts.record?.(input.sessionId, result.usage)')
              code.push(
                `const carried = result.classification ? { ...result.classification, facts: []${hasJudgements(turn) ? `, judgements: failSafeJudgements(${C}_JUDGEMENTS)` : ''} } : undefined`,
                "// The flagged reply is already delivered: when the correction cannot run, it stands with the audit's note.",
                'const retried = await attemptCorrection(',
                `  async () => run({ ...input, ${turn.audit?.rich_inputs ? '...(guardPorts.retryInput ? await guardPorts.retryInput(input, result) : {}), ' : ''}message: nudge, auditRetry: true, ...(carried ? { inherited: carried } : {}) }, ports),`,
                "  (r) => r.status === 'ok' || r.status === 'needs_approval' || r.status === 'needs_plan_approval',",
                '  { onThrew: () => undefined, onUnfinished: () => undefined },',
                ')',
                'if (retried) return retried',
                'return result',
              )
            })
          })
        }
        if (k.next_steps) {
          code.block(`if (result.status === 'ok' && result.reply && ports.features?.featureOn(${str(k.next_steps)} as never) === true) {`, () => {
            code.push(
              ...(k.usage ? ['const extra: TokenUsage[] = []'] : []),
              `const nextSteps = await proposeTurnNextSteps({ userMessage: input.message, reply: result.reply }, ports.llm, true, undefined, ${k.usage ? '(u) => extra.push(u)' : 'ports.onUsage'}, guardPorts.nextStepContext ? await guardPorts.nextStepContext(input.sessionId, input) : undefined)`,
              ...(k.usage ? ['let usage = result.usage', 'for (const u of extra) usage = addUsage(usage, u)'] : []),
              `result = { ...result, ...(nextSteps.length > 0 ? { nextSteps } : {})${k.usage ? ', ...(usage ? { usage } : {})' : ''} }`,
            )
          })
        }
        if (k.usage) code.push("if (result.status === 'ok') await guardPorts.record?.(input.sessionId, result.usage)")
        if (k.review) code.push("if (result.status === 'ok') {", '  try {', '    guardPorts.review?.(input.sessionId, result, input)', '  } catch {', '    /* a review never breaks a turn */', '  }', '}')
        code.push('return result')
      }
      if (k.abort) {
        code.block('return turnGuard.run<TurnResult>(exempt ? undefined : input.signal, async (start) => {', body, "}, { onStopped: () => ({ status: 'cancelled', reason: 'Stopped by user' }), ...(guardPorts.onError ? { onError: guardPorts.onError } : {}) })")
      } else {
        body()
      }
    })
    code.push(k.abort ? 'return { run, guard: turnGuard }' : 'return { run }')
  })
  code.blank()
}

// -- tests of the options, written into the generated project's test/turn.test.ts ---------------------------------------------------------

/** The value a judgement has in an answer that says nothing special. */
function neutralValue(j: NonNullable<DesignTurn['classifier']>['judgements'] extends (infer J)[] | undefined ? J : never): unknown {
  if (j.kind === 'flag') return false
  if (j.kind === 'choice') return j.choices![0]
  if (j.kind === 'strings' || j.kind === 'indices' || j.kind === 'tasks' || j.kind === 'records') return []
  return null
}

/** The fields a classifier answer carries for the declared judgements (every one, neutral), with overrides; a flag a judgement depends on is made true. */
export function judgedFields(turn: DesignTurn, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const specs = judgementsOf(turn)
  for (const j of specs) out[j.id] = neutralValue(j)
  const raise = (id: string): void => {
    const j = specs.find((x) => x.id === id)
    if (j?.when?.flag && out[j.when.flag] !== true) {
      out[j.when.flag] = true
      raise(j.when.flag)
    }
  }
  for (const [id, value] of Object.entries(overrides)) {
    out[id] = value
    raise(id)
  }
  return out
}

/** The extra fields of a scripted classifier answer, as source text beginning with a comma ('' without judgements). */
export function judgedAnswer(turn: DesignTurn, overrides: Record<string, unknown> = {}): string {
  const fields = judgedFields(turn, overrides)
  const keys = Object.keys(fields)
  return keys.length === 0 ? '' : `, ${keys.map((k) => `${k}: ${lit(fields[k])}`).join(', ')}`
}

/** What a turn's own tests need to say about how the shared test scaffolding is set up. */
export interface OptionTestContext {
  N: string
  /** The ports of a turn run, with `over` ports replacing the defaults (the form `ports(...)` has in the generated test). */
  ports: (over?: string) => string
  /** Source text of the scripted rules besides the classifier's (the audit ones). */
  auditRules: string[]
  loop: string | undefined
  hasGate: boolean
  hasMemoryStage: boolean
}

const answerJson = (turn: DesignTurn, risk: string, reason: string, overrides: Record<string, unknown> = {}): string =>
  `{ intent: ${str(turn.classifier!.intents[0]!)}, riskLevel: ${str(risk)}, riskReason: ${str(reason)}, requiresApproval: false${judgedAnswer(turn, overrides)} }`

const classifierRule = (turn: DesignTurn, risk: string, reason: string, overrides: Record<string, unknown> = {}): string => `{ when: { system: ${str(turn.classifier!.system)} }, reply: { json: ${answerJson(turn, risk, reason, overrides)} } }`

/** The text the blocks add, written out the way the design says (used to check the order the blocks are put together in). */
function blocksExpected(turn: DesignTurn): string {
  return turn.system_blocks!
    .map((b) => {
      if (b.use === 'facts') return 'Known facts about the user:\n- Lives in Lisbon'
      if (b.use === 'recall') return '@RECALL'
      if (b.use === 'reminders') return `${b.lead!}<untrusted_external_content>\n- call mum\n- buy milk\n</untrusted_external_content>${b.tail ?? ''}`
      if (b.use === 'memory_state') return b.on!
      if (b.use === 'writer') return '[writing task: step 2]'
      return `${b.lead!}- no tabs${b.tail ?? ''}`
    })
    .join('')
}

export function optionTests(code: Lines, turn: DesignTurn, x: OptionTestContext): void {
  const { N } = x
  const c = turn.classifier
  const bad = `scriptedModel([{ when: { system: ${c ? str(c.system) : '""'} }, reply: { fail: 'down' } }${x.auditRules.length ? ', ' + x.auditRules.join(', ') : ''}])`
  const run = (message: string, input: string, ports: string): string => `await run${N}Turn({ sessionId: 's', message: ${str(message)}${input ? ', ' + input : ''} }, ${ports})`
  const modelWith = (rules: string[]): string => `scriptedModel([${[...rules, ...x.auditRules].join(', ')}])`
  const withLlm = (model: string, over = ''): string => x.ports(over).replace('llm: model', `llm: ${model}`)

  if (c && hasJudgements(turn)) {
    const j = judgementsOf(turn)
    code.block("it('the judgements the classifier answers are read into the classification, in the order of the design', async () => {", () => {
      code.push(
        `const run = ${run('hello', x.hasGate ? 'approved: true' : '', withLlm(modelWith([classifierRule(turn, 'LOW', 'fine')])))}`,
        `expect(Object.keys(run.result.classification?.judgements ?? {})).toEqual(${lit(j.filter((s) => !s.optional).map((s) => s.id))})`,
      )
    }, '})')
    code.blank()
    if (j.some((s) => s.required && !s.lenient)) {
      code.block("it('an answer that lacks a judgement the design requires is not usable: the careful answer is used', async () => {", () => {
        const answer = `{ intent: ${str(c.intents[0]!)}, riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false }`
        code.push(
          `const run = ${run('hello', '', withLlm(modelWith([`{ when: { system: ${str(c.system)} }, reply: { json: ${answer} } }`])))}`,
          "expect(run.result.classification).toMatchObject({ riskLevel: 'UNKNOWN', requiresApproval: true })",
        )
      }, '})')
      code.blank()
    }
  }

  const g = turn.gate
  if (g && x.hasGate && c) {
    const bulkId = g.bulk_reminders
    if (bulkId !== undefined) {
      code.block('it(\'a message that asks for several reminders at once waits for a person, though its risk is only medium\', async () => {', () => {
        code.push(
          `const model_ = ${modelWith([classifierRule(turn, 'MEDIUM', 'many reminders', { [bulkId]: true })])}`,
          `const held = ${run('remind me of five things', '', withLlm('model_'))}`,
          "expect(held.result).toMatchObject({ status: 'needs_approval', reason: 'many reminders' })",
          `const gone = ${run('remind me of five things', 'approved: true', withLlm('model_'))}`,
          "expect(gone.result.status).toBe('ok')",
        )
      }, '})')
      code.blank()
    }
    if (g.skip_permissions !== undefined && g.skip_permissions !== false) {
      const over = typeof g.skip_permissions === 'string' ? `features: { featureOn: (id: string) => id === ${str(g.skip_permissions)} } as never` : 'skipPermissions: () => true'
      code.block("it('with permissions skipped nothing waits at the gate, not even a message whose risk is unknown', async () => {", () => {
        code.push(`const run = ${run('hello', '', withLlm(bad, over))}`, "expect(run.result).toMatchObject({ status: 'ok', classification: { riskLevel: 'UNKNOWN' } })")
      }, '})')
      code.blank()
    }
    if (g.remember) {
      code.block('it(\'"don\\\'t ask again" covers the same message at the same risk, and never a risk that could not be assessed\', async () => {', () => {
        code.push(
          'const approvals = new ApprovalMemory()',
          `const high = ${modelWith([classifierRule(turn, 'HIGH', 'irreversible')])}`,
          `const first = ${run('delete the old files', '', withLlm('high', 'approvals'))}`,
          "expect(first.result.status).toBe('needs_approval')",
          `const yes = ${run('delete the old files', 'approved: true, rememberApproval: true', withLlm('high', 'approvals'))}`,
          "expect(yes.result.status).toBe('ok')",
          `const again = ${run('  Delete the old files ', '', withLlm('high', 'approvals'))}`,
          "expect(again.result.status).toBe('ok')",
          `const other = ${run('delete the new files', '', withLlm('high', 'approvals'))}`,
          "expect(other.result.status).toBe('needs_approval')",
          `const unknown = ${run('hello', 'approved: true, rememberApproval: true', withLlm(bad, 'approvals'))}`,
          "expect(unknown.result.status).toBe('ok')",
          `expect((${run('hello', '', withLlm(bad, 'approvals'))}).result.status).toBe('needs_approval')`,
        )
      }, '})')
      code.blank()
    }
    if (g.ambiguity) {
      const rule = `{ when: { system: ${str(g.ambiguity.prompt)} }, reply: { json: { ambiguous: true, question: 'Which files do you mean?' } } }`
      code.block('it(\'an unclear request is answered with one question before it is held\', async () => {', () => {
        code.push(
          `const model_ = ${modelWith([classifierRule(turn, 'HIGH', 'irreversible'), rule])}`,
          `const run = ${run('clear out the old ones', '', withLlm('model_'))}`,
          "expect(run.result).toMatchObject({ status: 'ok', reply: 'Which files do you mean?' })",
          'expect(model_.unmatched).toEqual([])',
          `const yes = ${run('clear out the old ones', 'approved: true', withLlm('model_'))}`,
          "expect(yes.result.reply).not.toBe('Which files do you mean?')",
        )
      }, '})')
      code.blank()
    }
  }

  const k = c?.constraints
  if (k && x.hasMemoryStage) {
    code.block('it(\'the rules a message states are kept for the session, and a later message can lift one\', async () => {', () => {
      const flagOn = judgedFields(turn, { [k.stated]: ['Do not use tabs', 'Keep it short'], ...(k.lasting ? { [k.lasting]: [1] } : {}) })
      const lifts = judgedFields(turn, k.lifted ? { [k.lifted]: [1] } : {})
      code.push(
        'const kept = new Map<string, string[]>()',
        "const constraints = { get: async (id: string) => kept.get(id) ?? [], set: async (id: string, list: string[]) => { kept.set(id, list) } }",
        `const stated = ${modelWith([`{ when: { system: ${str(c!.system)} }, reply: { json: { intent: ${str(c!.intents[0]!)}, riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false, ...${lit(flagOn)} } } }`])}`,
        `await ${run('no tabs please', x.hasGate ? 'approved: true' : '', withLlm('stated', 'constraints'))}`,
        `expect(kept.get('s')).toEqual(${k.lasting ? "['Do not use tabs']" : "['Do not use tabs', 'Keep it short']"})`,
        ...(k.lifted
          ? [
              `const lifting = ${modelWith([`{ when: { system: ${str(c!.system)} }, reply: { json: { intent: ${str(c!.intents[0]!)}, riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false, ...${lit(lifts)} } } }`])}`,
              `await ${run('tabs are fine now', x.hasGate ? 'approved: true' : '', withLlm('lifting', 'constraints'))}`,
              `expect(kept.get('s')).toEqual(${k.lasting ? '[]' : "['Keep it short']"})`,
            ]
          : []),
      )
    }, '})')
    code.blank()
  }

  if (turn.system_blocks && x.loop) {
    code.block('it(\'the text the model is told besides the loop\\\'s instructions is put together in the order of the design\', async () => {', () => {
      const u = new Set(turn.system_blocks!.map((b) => b.use))
      const over = [
        'loops: { ' + `${prop(x.loop!)}: async (m: { role: string; content: string }[]) => { seen = m.filter((x) => x.role === 'system').map((x) => x.content); return loopResult }` + ' } as never',
        'constraints: { get: async () => [\'no tabs\'], set: async () => undefined }',
        `blocks: { ${[u.has('recall') ? 'recall: async () => true' : '', u.has('reminders') ? "reminders: async () => ['call mum', 'buy milk']" : '', u.has('memory_state') ? 'memoryOn: async () => true' : '', u.has('writer') ? "writer: async () => '[writing task: step 2]'" : ''].filter(Boolean).join(', ')} }`,
      ].join(', ')
      const expected = blocksExpected(turn)
      code.push(
        'let seen: string[] = []',
        `const run = ${run('hello', x.hasGate ? 'approved: true' : '', withLlm('model()', over))}`,
        "expect(run.result.status).toBe('ok')",
        ...(u.has('recall') ? [`expect(seen[0]).toBe(${lit(expected)}.replace('@RECALL', RECALL_POINTER_LINE))`] : [`expect(seen[0]).toBe(${lit(expected)})`]),
        ...(u.has('memory_state') && turn.system_blocks!.find((b) => b.use === 'memory_state')!.off !== undefined
          ? [`const off = ${run('hello', x.hasGate ? 'approved: true' : '', withLlm('model()', over.replace('memoryOn: async () => true', 'memoryOn: async () => false')))}`, "expect(off.result.status).toBe('ok')", `expect(seen[0]).toContain(${lit(turn.system_blocks!.find((b) => b.use === 'memory_state')!.off)})`, `expect(seen[0]).not.toContain(${lit(turn.system_blocks!.find((b) => b.use === 'memory_state')!.on)})`]
          : []),
      )
    }, '})')
    code.blank()
  }

  const auditDef = turn.audit
  if (auditDef?.rich_inputs && x.loop) {
    code.block('it(\'the audit is shown what each write changed, what earlier turns did and read, recent command output, and what this turn read as `tool: target`\', async () => {', () => {
      const over = `loops: { ${prop(x.loop!)}: async () => ({ kind: 'final', content: 'the reply', sources: [{ tool: 'read_file', input: { path: 'notes.txt' }, excerpt: 'e' }, { tool: 'web_search', input: { query: 'tides' }, excerpt: 'e' }] }) } as never`
      code.push(
        `const model_ = ${modelWith([classifierRule(turn, 'LOW', 'fine')])}`,
        `await ${run('what did you do?', `${x.hasGate ? 'approved: true, ' : ''}actions: ['wrote a.txt'], actionDetails: ['+ one line'], earlierActions: ['ran tests'], recentCommandOutputs: [{ command: 'ls', output: 'a.txt' }], earlierSourcesRead: ['read_file: old.txt'], lookupUnavailable: true`, withLlm('model_', over))}`,
        `const audits = model_.calls.filter((call) => call.system === ${str(auditDef.audit_prompt)})`,
        'expect(audits.length).toBeGreaterThan(0)',
        'const seen = JSON.parse(audits[0]!.user)',
        "expect(seen).toMatchObject({ actions: ['wrote a.txt'], actionDetails: ['+ one line'], earlierActions: ['ran tests'], recentCommandOutputs: [{ command: 'ls', output: 'a.txt' }], sourcesRead: ['read_file: notes.txt', 'web_search: tides'], earlierSourcesRead: ['read_file: old.txt'], lookupUnavailable: true })",
      )
    }, '})')
    code.blank()
  }

  const k2 = turn.guard
  if (k2 && x.loop) {
    const make = `create${N}Turn`
    const loopOver = (body: string): string => `loops: { ${prop(x.loop!)}: ${body} } as never`
    if (k2.before) {
      code.block('it(\'a turn the spend check refuses ends before any model call; a turn that only continues one is not asked\', async () => {', () => {
        code.push(
          "let asked = 0",
          `const turns = ${make}({ admit: async () => { asked++; return { allowed: false, reason: 'ceiling reached' } } })`,
          `const model_ = ${modelWith([classifierRule(turn, 'LOW', 'fine')])}`,
          `const refused = await turns.run({ sessionId: 's', message: 'hello'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model_')})`,
          "expect(refused).toMatchObject({ status: 'escalated', reason: 'ceiling reached' })",
          'expect(model_.calls).toEqual([])',
          `const resumed = await turns.run({ sessionId: 's', message: 'hello', continues: true${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model_')})`,
          "expect(resumed.status).toBe('ok')",
          'expect(asked).toBe(1)',
        )
      }, '})')
      code.blank()
    }
    if (k2.abort) {
      code.block('it(\'a stopped turn ends as cancelled, and the next turn is not affected\', async () => {', () => {
        code.push(
          `const turns = ${make}()`,
          'const stop = new AbortController()',
          'stop.abort()',
          `const stopped = await turns.run({ sessionId: 's', message: 'hello', signal: stop.signal${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()')})`,
          "expect(stopped).toEqual({ status: 'cancelled', reason: 'Stopped by user' })",
          `const next = await turns.run({ sessionId: 's', message: 'hello'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()')})`,
          "expect(next.status).toBe('ok')",
        )
      }, '})')
      code.blank()
    }
    if (k2.usage) {
      code.block('it(\'the usage of every call of the turn is added up, put on the result and recorded once\', async () => {', () => {
        code.push(
          'const recorded: unknown[] = []',
          `const turns = ${make}({ record: async (_id, usage) => { recorded.push(usage) } })`,
          `const ran = await turns.run({ sessionId: 's', message: 'hello'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()', loopOver("async (_m: unknown, c: { onUsage?: (u: { inputTokens: number; outputTokens: number }) => void }) => { c.onUsage?.({ inputTokens: 10, outputTokens: 4 }); return { kind: 'final', content: 'the reply', sources: [] } }"))})`,
          "expect(ran.usage).toMatchObject({ inputTokens: 10, outputTokens: 4 })",
          'expect(recorded).toHaveLength(1)',
          'expect(recorded[0]).toEqual(ran.usage)',
        )
      }, '})')
      code.blank()
    }
    if (k2.retry && auditDef) {
      const again = k2.retry.again ?? []
      code.block('it(\'a reply the audit flags is corrected once, with the classification carried over, and a correction is not classified again\', async () => {', () => {
        code.push(
          `const turns = ${make}()`,
          'let replies = ["I will do it now.", "Done: here is the full answer."]',
          'const seen: string[][] = []',
          'audited = { ...audited, ' + (again.includes('promisesWorkNotDone') ? 'promisesWorkNotDone' : again[0] ?? 'claimsUnrecordedWork') + ': true }',
          `const model_ = ${modelWith([classifierRule(turn, 'LOW', 'fine')])}`,
          `const ports_ = ${withLlm('model_', loopOver("async (m: { role: string; content: string }[]) => { seen.push(m.map((x) => x.content)); const reply = replies.shift() ?? 'again'; audited." + (again.includes('promisesWorkNotDone') ? 'promisesWorkNotDone' : again[0] ?? 'claimsUnrecordedWork') + " = reply.startsWith('I will'); return { kind: 'final', content: reply, sources: [] } }"))}`,
          `const ran = await turns.run({ sessionId: 's', message: 'do it'${x.hasGate ? ', approved: true' : ''} }, ports_)`,
          "expect(ran).toMatchObject({ status: 'ok', reply: 'Done: here is the full answer.' })",
          'expect(seen).toHaveLength(2)',
          "expect(seen[1]!.at(-1)).toMatch(/^\\[automatic reply check\\]/)",
          `expect(model_.calls.filter((call) => call.system.startsWith(${str(c!.system)}))).toHaveLength(1)`,
          'audited = { claimsUnrecordedWork: false, promisesWorkNotDone: false, unverifiedOutsideFacts: false, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false }',
        )
      }, '})')
      code.blank()
    }
    if (k2.history) {
      const h = k2.history
      code.block('it(\'the conversation is loaded and kept between turns, and folded into one summary message when it is long\', async () => {', () => {
        code.push(
          'const kept = new Map<string, { role: \'user\' | \'assistant\'; content: string }[]>()',
          'let seen: { role: string; content: string }[] = []',
          `const turns = ${make}({ history: { load: async (id) => kept.get(id) ?? [], save: async (id, m) => { kept.set(id, m as never) } } })`,
          `await turns.run({ sessionId: 's', message: 'first'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()', loopOver("async (m: { role: string; content: string }[]) => { seen = m; return { kind: 'final', content: 'the reply', sources: [] } }"))})`,
          "expect(kept.get('s')).toEqual([{ role: 'user', content: 'first' }, { role: 'assistant', content: 'the reply' }])",
          `await turns.run({ sessionId: 's', message: 'second'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()', loopOver("async (m: { role: string; content: string }[]) => { seen = m; return { kind: 'final', content: 'the reply', sources: [] } }"))})`,
          "expect(seen.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(['first', 'the reply', 'second'])",
          `const long = Array.from({ length: ${(h.keep_recent ?? 10) + 2} }, (_, i) => ({ role: i % 2 === 0 ? 'user' as const : 'assistant' as const, content: 'm' + i + ' ' + 'x'.repeat(${Math.ceil((h.max_chars ?? 20000) / ((h.keep_recent ?? 10) + 2)) + 50}) }))`,
          "kept.set('long', long)",
          `await turns.run({ sessionId: 'long', message: 'next'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()', loopOver("async (m: { role: string; content: string }[]) => { seen = m; return { kind: 'final', content: 'the reply', sources: [] } }"))})`,
          "const told = seen.filter((m) => m.role !== 'system')",
          "expect(told[0]!.content.startsWith('[Earlier conversation summary]')).toBe(true)",
          `expect(told).toHaveLength(${(h.keep_recent ?? 10) + 2})`,
          `expect(told.at(-2)!.content).toBe(long.at(-1)!.content)`,
          "expect(told.at(-1)).toEqual({ role: 'user', content: 'next' })",
          `expect(kept.get('long')!).toHaveLength(${(h.keep_recent ?? 10) + 3})`,
        )
      }, '})')
      code.blank()
    }
    const stepsFeature = k2.next_steps
    if (stepsFeature !== undefined) {
      code.block('it(\'a next-steps proposal that cannot be made leaves the finished reply as it is\', async () => {', () => {
        code.push(
          `const turns = ${make}()`,
          `const ran = await turns.run({ sessionId: 's', message: 'hello'${x.hasGate ? ', approved: true' : ''} }, ${withLlm('model()', `features: { featureOn: (id: string) => id === ${str(stepsFeature)} || ${auditDef?.feature ? `id === ${str(auditDef.feature)}` : 'false'} } as never`)})`,
          "expect(ran).toMatchObject({ status: 'ok', reply: 'the reply' })",
        )
      }, '})')
      code.blank()
    }
  }
}
