// What a design's `turn` becomes: src/turn.ts (the stage order as data for the turn sequencer, and one function per turn that runs it: the
// classifier, the memory block, the plan gate, the goal view, a tool loop, the reply audit and the app's own stages) and test/turn.test.ts.
// Nothing is written for a design that has no `turn`.
import type { AppDesign, DesignTurn } from '@buildaharness/flow-spec/design'
import { RT, KIT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { auditInput, blocksExpression, classifierDeclarations, constraintCode, coreFor, failSafeJudged, featureRefs, gateStage, guardCode, hasContextState, hasGuard, hasJudgements, judgedAnswer, optionPorts, optionTests, schemaJudged } from './emit-turn-options.js'
import { harnessStage } from './emit-harness.js'
import { Lines, pascal, prop, str, upperSnake } from './text.js'

const CORE = `/** What a turn gives back. \`status\` is \`ok\` for an answer; a stage that stops the turn to wait says why (\`needs_approval\`, \`needs_plan_approval\`, \`escalated\`, or its own). */
export interface TurnResult {
  status: string
  reply?: string
  /** A note from the reply audit, to show next to the reply. */
  notice?: string
  reason?: string
  pendingActionId?: string
  planApprovalId?: string
  classification?: Classification
  /** What the reply audit found, when it ran: an app that retries on a finding reads it here. */
  audit?: ReplyAudit
}

/** What one message is: an intent, how risky it is, and whether a person must approve. A failed classification is \`UNKNOWN\`, never \`LOW\`. */
export interface Classification {
  intent: string
  riskLevel: IntentRiskLevel
  riskReason: string
  requiresApproval: boolean
  /** The lasting facts the message states, when the classifier is asked for them. */
  facts?: ClassifiedFact[]
}

/** A fact the classifier found in the message, with how sure it is; the memory decides where it lands. */
export interface ClassifiedFact {
  text: string
  durable: boolean
  confidence: 'high' | 'medium' | 'low'
  category?: string
  containsSecret?: boolean
  looksLikeInstruction?: boolean
}

export interface TurnInput {
  sessionId: string
  message: string
  /** The conversation before this message. */
  history?: ChatMessage[]
  /** What the system recorded as carried out this turn, for the reply audit. */
  actions?: string[]
  /** A person already said yes to this message: the \`gate\` stage lets it through. */
  approved?: boolean
  /** The classification of the turn this one corrects (an audit retry): it is not classified again, and carries no facts. */
  inherited?: Classification
}

/** The working state of one turn: what the stages hand on to each other. A stage of the app's own may change it. */
export interface TurnState {
  input: TurnInput
  classification?: Classification
  memoryBlock?: string
  goals?: GoalGraphView
  reply?: string
  sources: TurnSource[]
  notice?: string
  audit?: ReplyAudit
}

/** A stage the app writes: it goes on (\`proceedTurn()\`) or ends the turn with a result (\`finishTurn(...)\`). */
export type AppStage = (state: TurnState) => Promise<TurnStageOutcome<TurnResult>>

/** Runs a loop on the messages; \`risk\` is the classifier's, when there was one. */
export type LoopRunner = (messages: ChatMessage[], context: { risk?: IntentRiskLevel }) => Promise<TurnLoopResult>

/** What a turn keeps of a page or file a loop read (the generated loops give this shape). */
export interface TurnSource {
  tool: string
  input: Record<string, unknown>
  excerpt: string
}

/** What a loop ends with, as a turn reads it (the generated loops give this shape). */
export type TurnLoopResult = { kind: 'final'; content: string; sources: TurnSource[] } | { kind: 'needs_approval'; pendingActionId: string; reason: string } | { kind: 'escalated'; reason: string }

const messagesOf = (s: TurnState): ChatMessage[] => [...(s.memoryBlock ? [{ role: 'system' as const, content: s.memoryBlock }] : []), ...(s.input.history ?? []), { role: 'user' as const, content: s.input.message }]`

type Use = DesignTurn['stages'][number]['use']

function turnCode(code: Lines, name: string, turn: DesignTurn, memory?: AppDesign['memory']): void {
  const N = pascal(name)
  const C = upperSnake(name)
  const uses = turn.stages.map((s) => s.use as Use)
  const loops = [...new Set(uses.filter((u) => u.startsWith('loop:')).map((u) => u.slice(5)))]
  const apps = [...new Set(uses.filter((u) => u.startsWith('app:')).map((u) => u.slice(4)))]
  const has = (u: string): boolean => uses.includes(u)
  code.push(`/** The order of the turn \`${name}\`, as the design says it. The last stage, \`respond\`, is added: it ends the turn with the reply. */`)
  code.block(`export const ${C}_TURN: TurnDesign = {`, () => {
    code.block('stages: [', () => {
      for (const s of turn.stages) code.push(`{ id: ${str(s.id)}${s.pauses?.length ? `, pauses: [${s.pauses.map(str).join(', ')}]` : ''} },`)
      code.push("{ id: 'respond' },")
    }, '],')
  }, '}')
  code.blank()
  // A classifier no stage runs has no use for its schema, judgements or state: they would only be unused code.
  if (turn.classifier && has('classify')) {
    const keyProp = (turn.classifier.fact_keys ? ' key: { type: \'string\' },' : '') + (turn.classifier.fact_evidence ? ' evidence: { type: \'string\' }, redactedText: { type: \'string\' },' : '')
    const factsSchema = turn.classifier.facts ? ", statesDurableFacts: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, durable: { type: 'boolean' }, confidence: { type: 'string', enum: ['high', 'medium', 'low'] }, category: { type: 'string' }," + keyProp + " containsSecret: { type: 'boolean' }, looksLikeInstruction: { type: 'boolean' } }, required: ['text', 'durable', 'confidence'] } }" : ''
    classifierDeclarations(code, C, N, turn, has)
    const judged = schemaJudged(C, turn)
    code.push(`const ${C}_INTENTS = ${lit(turn.classifier.intents)} as const`, `const ${C}_SCHEMA = { type: 'object', properties: { intent: { type: 'string', enum: [...${C}_INTENTS] }, riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] }, riskReason: { type: 'string' }, requiresApproval: { type: 'boolean' }${factsSchema}${judged.props} }, required: ['intent', 'riskLevel', 'riskReason', 'requiresApproval'${judged.required}] }`, '')
  }
  code.block(`export interface ${N}TurnPorts {`, () => {
    if (turn.classifier || turn.audit || turn.grounding || turn.steering?.goal_identity) code.push('/** The model that classifies the message, audits and checks the reply, and finds the goal. */', 'llm: ILLMClient')
    if (loops.length) code.push('/** Runs each loop the turn uses (the generated `run<Loop>Loop`, with the app\'s ports). */', `loops: { ${loops.map((l) => `${prop(l)}: LoopRunner`).join('; ')} }`)
    if (has('memory')) code.push(turn.classifier?.facts ? `memory: Pick<Memory, 'render' | 'submit'${turn.classifier.context?.some((n) => n.source === 'known_fact_keys') ? " | 'facts'" : ''}>` : 'memory: Pick<Memory, \'render\'>')
    if (has('plans')) code.push('plans: Pick<Plans, \'status\'>')
    if (has('goals')) code.push(turn.steering?.goal_identity ? "goals: Pick<Goals, 'view' | 'chooseThread' | 'syncThread'>" : 'goals: Pick<Goals, \'view\'>')
    if (turn.steering) code.push('/** Messages sent while a turn runs (`createSteering`): each turn takes in what was sent meanwhile. */', "steering?: Pick<Steering, 'begin'>")
    if (has('harness')) code.push('/** Runs the turn through the harness (`createHarness`). */', 'harness: Pick<Harness, \'run\'>')
    if (apps.length) code.push('/** The stages the app writes. */', `stages: { ${apps.map((a) => `${prop(a)}: AppStage`).join('; ')} }`)
    if (featureRefs(turn).length) code.push('features?: { featureOn(id: ' + 'SwitchId' + '): boolean }')
    optionPorts(code, turn)
    if (turn.audit || turn.classifier || turn.grounding || turn.steering?.goal_identity) code.push('onUsage?: (usage: TokenUsage) => void')
  })
  code.blank()
  code.push(`/** Runs the turn \`${name}\` on one message. Ends with an answer, or at the stage that stopped it to wait. */`)
  code.block(`export function run${N}Turn(input: TurnInput, ports: ${N}TurnPorts): Promise<TurnRun<TurnResult>> {`, () => {
    code.push("const state: TurnState = { input, sources: [] }")
    // A correction of a reply already delivered takes in nothing: what was sent meanwhile stays queued for the caller.
    if (turn.steering) code.push('const steer = input.inherited ? undefined : ports.steering?.begin(input.sessionId)')
    code.block('const handlers: TurnStageHandlers<TurnState, TurnResult> = {', () => {
      for (const s of turn.stages) {
        const use = s.use
        const id = prop(s.id)
        if (use === 'classify') {
          code.block(`${id}: async (s) => {`, () => {
            if (hasContextState(turn)) code.push(`const state: IntentContextState = s.input.inherited ? { hasActivePlan: false } : await ${C}_STATE(ports, s.input.sessionId)`)
            code.push(
              's.input.inherited',
              `  ? (s.classification = { ...s.input.inherited, facts: [] })`,
              `  : (s.classification = await classifyIntent<Classification>({`)
            code.push(
              `  client: ports.llm,`,
              `  message: s.input.message,`,
              turn.classifier!.context?.length ? `  system: () => buildIntentPromptFromNotes(${str(turn.classifier!.system)}, ${C}_CONTEXT, state),` : `  system: ${str(turn.classifier!.system)},`,
              `  schema: ${C}_SCHEMA,`,
              `  ...(ports.onUsage ? { onUsage: ports.onUsage } : {}),`,
              `  read: (parsed) => {`,
              `    const p = parsed as Record<string, unknown>`,
              `    if (!${C}_INTENTS.includes(p.intent as never) || !['LOW', 'MEDIUM', 'HIGH'].includes(p.riskLevel as string) || typeof p.riskReason !== 'string' || typeof p.requiresApproval !== 'boolean') return null`,
              ...(hasJudgements(turn) ? [`    const judged = readJudgements(parsed, ${C}_JUDGEMENTS, { hasActivePlan: state.hasActivePlan, riskLevel: p.riskLevel as string, listed: intentContextCounts(state) })`, '    if (!judged) return null'] : []),
              ...(turn.classifier!.facts
                ? [
                    `    const facts: ClassifiedFact[] = Array.isArray(p.statesDurableFacts) ? p.statesDurableFacts.flatMap((f: unknown) => { const x = f as Record<string, unknown>; return typeof x?.text === 'string' && typeof x.durable === 'boolean' && ['high', 'medium', 'low'].includes(x.confidence as string) ? [{ text: x.text, durable: x.durable, confidence: x.confidence as ClassifiedFact['confidence'], ...(typeof x.category === 'string' ? { category: x.category } : {}), ${turn.classifier!.fact_keys ? "...(typeof x.key === 'string' ? { key: x.key } : {}), " : ''}${turn.classifier!.fact_evidence ? "...(typeof x.evidence === 'string' ? { evidence: x.evidence } : {}), ...(typeof x.redactedText === 'string' ? { redactedText: x.redactedText } : {}), " : ''}...(typeof x.containsSecret === 'boolean' ? { containsSecret: x.containsSecret } : {}), ...(typeof x.looksLikeInstruction === 'boolean' ? { looksLikeInstruction: x.looksLikeInstruction } : {}) }] : [] }) : []`,
                    `    return { intent: p.intent as string, riskLevel: p.riskLevel as IntentRiskLevel, riskReason: p.riskReason, requiresApproval: p.requiresApproval, facts${hasJudgements(turn) ? ', judgements: judged' : ''} }`,
                  ]
                : [`    return { intent: p.intent as string, riskLevel: p.riskLevel as IntentRiskLevel, riskReason: p.riskReason, requiresApproval: p.requiresApproval${hasJudgements(turn) ? ', judgements: judged' : ''} }`]),
              `  },`,
              `  failSafe: (cause) => ({ intent: ${C}_INTENTS[0], ...failSafeRisk('The message could not be classified', cause)${failSafeJudged(C, turn)} }),`,
              `}))`,
              'return proceedTurn()',
            )
          }, '},')
        } else if (use === 'memory') {
          code.block(`${id}: async (s) => {`, () => {
            // The block is read before this message's own facts are kept: what the model is told is what was known when the message came.
            constraintCode(code, turn)
            code.push(turn.system_blocks ? `s.memoryBlock = ${blocksExpression(turn)}` : 's.memoryBlock = (await ports.memory.render()).block')
            const factKey = (turn.classifier?.fact_keys ? '...(f.key !== undefined ? { key: f.key } : {}), ' : '') + (turn.classifier?.fact_evidence ? '...(f.evidence !== undefined ? { evidence: f.evidence } : {}), ' : '')
            const redacted = turn.classifier?.fact_evidence ? ', ...(f.redactedText !== undefined ? { redactedText: f.redactedText } : {})' : ''
            const detailed = memory !== undefined && (memory.record || memory.project_scope || memory.supersession)
            if (turn.classifier?.facts && detailed) code.push("for (const f of s.classification?.facts ?? []) await ports.memory.submit({ text: f.text, source: 'model_inferred', durable: f.durable, confidence: f.confidence, " + factKey + "...(f.category !== undefined ? { category: f.category } : {}), ...(f.containsSecret !== undefined || f.looksLikeInstruction !== undefined ? { judgement: { ...(f.containsSecret !== undefined ? { containsSecret: f.containsSecret } : {}), ...(f.looksLikeInstruction !== undefined ? { looksLikeInstruction: f.looksLikeInstruction } : {})" + redacted + " } } : {}) }, 'in_turn', `turn:${s.input.sessionId}`)")
            else if (turn.classifier?.facts) code.push("for (const f of s.classification?.facts ?? []) await ports.memory.submit({ text: f.text, source: 'model_inferred', durable: f.durable, confidence: f.confidence, " + factKey + "...(f.containsSecret !== undefined || f.looksLikeInstruction !== undefined ? { judgement: { ...(f.containsSecret !== undefined ? { containsSecret: f.containsSecret } : {}), ...(f.looksLikeInstruction !== undefined ? { looksLikeInstruction: f.looksLikeInstruction } : {})" + redacted + " } } : {}) })")
            code.push('return proceedTurn()')
          }, '},')
        } else if (use === 'gate') {
          code.block(`${id}: async (s) => {`, () => {
            if (turn.gate) return gateStage(code, turn)
            code.push(
              '// Decided on the risk level alone, never on the model\'s own `requiresApproval`: a failed classification (UNKNOWN) and a HIGH risk wait for a person.',
              'const c = s.classification',
              "if (c && s.input.approved !== true && (c.riskLevel === 'UNKNOWN' || c.riskLevel === 'HIGH')) return finishTurn({ status: 'needs_approval', reason: c.riskReason, classification: c })",
              'return proceedTurn()',
            )
          }, '},')
        } else if (use === 'plans') {
          code.block(`${id}: async (s) => {`, () => {
            code.push("const status = await ports.plans.status(s.input.sessionId)", "if (status?.plan.mode === 'awaiting_approval' && status.plan.planApprovalId) return finishTurn({ status: 'needs_plan_approval', planApprovalId: status.plan.planApprovalId, reason: 'A plan is waiting for your yes.' })", 'return proceedTurn()')
          }, '},')
        } else if (use === 'goals') {
          code.block(`${id}: async (s) => {`, () => {
            if (turn.steering?.goal_identity) code.push('if (!s.input.inherited) s.goalThreadId = (await ports.goals.chooseThread(s.input.sessionId, s.input.message, ports.llm, ports.onUsage)) ?? s.goalThreadId')
            code.push('s.goals = await ports.goals.view(s.input.sessionId)', 'return proceedTurn()')
          }, '},')
        } else if (use.startsWith('loop:')) {
          const loop = use.slice(5)
          code.block(`${id}: async (s) => {`, () => {
            code.push(
              `const result = await ports.loops[${str(loop)}](messagesOf(s), { ...(s.classification ? { risk: s.classification.riskLevel } : {})${turn.steering ? ', ...(steer ? { steering: steer } : {})' : ''}${turn.guard?.usage ? ', ...(ports.onUsage ? { onUsage: ports.onUsage } : {})' : ''} })`,
              "if (result.kind === 'needs_approval') return finishTurn({ status: 'needs_approval', pendingActionId: result.pendingActionId, reason: result.reason, ...(s.classification ? { classification: s.classification } : {}) })",
              "if (result.kind === 'escalated') return finishTurn({ status: 'escalated', reason: result.reason })",
              's.reply = result.content',
              's.sources = result.sources',
              'return proceedTurn()',
            )
          }, '},')
        } else if (use === 'audit') {
          code.block(`${id}: async (s) => {`, () => {
            if (turn.audit?.feature) code.push(`if (ports.features?.featureOn(${str(turn.audit.feature)} as never) !== true) return proceedTurn()`)
            code.push(
              "if (s.reply === undefined) return proceedTurn()",
              'const actions = s.input.actions ?? []',
              `const audit = await auditReply(${auditInput(turn)}, ports.llm, { audit: ${str(turn.audit!.audit_prompt)}, responds: ${str(turn.audit!.responds_prompt)} }, { checkNonAnswer: true, ...(ports.onUsage ? { onUsage: ports.onUsage } : {}) })`,
              's.audit = audit',
              's.notice = replyAuditNotice(audit, actions)',
              'return proceedTurn()',
            )
          }, '},')
        } else if (use === 'grounding') {
          code.block(`${id}: async (s) => {`, () => {
            if (turn.grounding?.feature) code.push(`if (ports.features?.featureOn(${str(turn.grounding.feature)} as never) !== true) return proceedTurn()`)
            code.push(
              'if (s.reply === undefined) return proceedTurn()',
              's.grounding = await checkReplyGrounding({ question: s.input.message, reply: s.reply, sources: s.sources.map((x) => ({ tool: x.tool, target: sourceTarget(x.input), excerpt: x.excerpt })) }, ports.llm, undefined, ports.onUsage)',
              'return proceedTurn()',
            )
          }, '},')
        } else if (use === 'harness') {
          harnessStage(code, s.id, turn.steering !== undefined, turn.steering?.goal_identity === true)
        } else if (use.startsWith('app:')) {
          code.push(`${id}: (s) => ports.stages[${str(use.slice(4))}](s),`)
        }
      }
      code.push(`respond: async (s) => finishTurn({ status: 'ok', reply: s.reply ?? '', ...(s.notice ? { notice: s.notice } : {}), ...(s.audit ? { audit: s.audit } : {}), ...(s.classification ? { classification: s.classification } : {})${turn.grounding ? ', ...(s.grounding ? { grounding: s.grounding } : {})' : ''}${turn.steering ? ', ...(steer && steer.absorbed().length ? { absorbed: steer.absorbed() } : {})' : ''} }),`)
    }, '}')
    if (turn.steering) code.push('// what the turn did not take in goes back to the inbox, never dropped', `return runTurnStages(${C}_TURN, handlers, state).finally(() => void steer?.end())`)
    else code.push(`return runTurnStages(${C}_TURN, handlers, state)`)
  })
  code.blank()
  if (hasGuard(turn)) guardCode(code, name, turn)
}

export function turnFile(d: Pick<AppDesign, 'turn' | 'features' | 'loops'> & Partial<Pick<AppDesign, 'memory'>>, header: string): string {
  const code = new Lines()
  code.push(coreFor(CORE, d.turn), '')
  for (const [name, turn] of Object.entries(d.turn ?? {})) turnCode(code, name, turn, d.memory)
  const text = code.toString()
  return assemble(header, text, [
    value(RT, 'auditReply'), value(RT, 'classifyIntent'), value(RT, 'failSafeRisk'), value(RT, 'finishTurn'), value(RT, 'proceedTurn'), value(RT, 'replyAuditNotice'), value(RT, 'runTurnStages'),
    type(RT, 'ChatMessage'), type(RT, 'GoalGraphView'), type(RT, 'ILLMClient'), type(RT, 'IntentRiskLevel'), type(RT, 'ReplyAudit'), type(RT, 'TokenUsage'), type(RT, 'TurnDesign'), type(RT, 'TurnRun'), type(RT, 'TurnStageHandlers'), type(RT, 'TurnStageOutcome'),
    value(RT, 'evaluateMessageGate'), value(RT, 'canRememberApproval'), value(RT, 'scopeOfMessage'), value(RT, 'checkAmbiguity'), value(RT, 'buildIntentPromptFromNotes'), value(RT, 'readJudgements'), value(RT, 'judgementSchema'), value(RT, 'failSafeJudgements'), value(RT, 'intentContextCounts'),
    value(RT, 'applyConstraintJudgements'), value(RT, 'listBlock'), value(RT, 'reminderListBlock'), value(RT, 'flagBlock'), value(RT, 'composeSystemText'), value(RT, 'describeSourcesRead'), value(RT, 'RECALL_POINTER_LINE'), value(RT, 'admitTurn'), value(RT, 'createTurnGuard'), value(RT, 'createRetryBudget'), value(RT, 'mayRetry'),
    value(RT, 'attemptCorrection'), value(RT, 'auditRetryNudge'), value(RT, 'createUsageAccumulator'), value(RT, 'createActionRecordFormat'), value(RT, 'addUsage'), value(RT, 'proposeTurnNextSteps'), value(RT, 'compactTranscript'), value(RT, 'compactTranscriptSemantic'), value(RT, 'messagesAboutToBeCompacted'), value(RT, 'createSemanticSummarizer'), type(RT, 'CompactionLimits'),
    type(RT, 'IntentContextNote'), type(RT, 'IntentContextState'), type(RT, 'JudgementSpec'), type(RT, 'TurnAdmission'), type(RT, 'TurnGuard'), type(RT, 'ApprovalMemory'), type(RT, 'NextStepContext'), type(RT, 'NextStepSuggestion'),
    type('./harness.js', 'Harness'), type('./memory.js', 'Memory'), type('./plans.js', 'Plans'), type('./goals.js', 'Goals'), type('./goals.js', 'Steering'), type('./goals.js', 'SteeringRun'), type('./features.js', 'SwitchId'),
    value(RT, 'checkReplyGrounding'), value(RT, 'sourceTarget'), type(RT, 'GroundingResult'),
  ])
}

// -- tests ----------------------------------------------------------------------------------------------------------------

function turnTests(code: Lines, name: string, turn: DesignTurn): void {
  const N = pascal(name)
  const uses = turn.stages.map((s) => s.use as Use)
  const loops = [...new Set(uses.filter((u) => u.startsWith('loop:')).map((u) => u.slice(5)))]
  const apps = [...new Set(uses.filter((u) => u.startsWith('app:')).map((u) => u.slice(4)))]
  const has = (u: string): boolean => uses.includes(u)
  const ids = turn.stages.map((s) => s.id)
  const first = loops[0]
  const rules: string[] = []
  // The classifier counts only where a `classify` stage runs it.
  const classified = has('classify') ? turn.classifier : undefined
  if (classified) rules.push(`{ when: { system: ${str(classified.system)} }, reply: { json: { intent: ${str(classified.intents[0]!)}, riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false${judgedAnswer(turn)} } } }`)
  if (turn.audit) rules.push(`{ when: { system: ${str(turn.audit.audit_prompt)} }, reply: { json: audited } }`, `{ when: { system: ${str(turn.audit.responds_prompt)} }, reply: { json: { respondsToMessage: true } } }`)
  const ports = (over = ''): string =>
    `{ ${[
      turn.classifier || turn.audit || turn.grounding || turn.steering?.goal_identity ? 'llm: model' : '',
      loops.length && !over.startsWith('loops') ? `loops: { ${loops.map((l) => `${prop(l)}: async (_m, c) => { risks.push(c.risk); return loopResult }`).join(', ')} }` : '',
      has('memory') ? `memory: { render: async () => ({ block: 'Known facts about the user:\\n- Lives in Lisbon', shown: [], droppedCount: 0 }), submit: async (f: unknown) => { submitted.push(f); return { route: 'durable' } }${turn.classifier?.context?.some((n) => n.source === 'known_fact_keys') ? ', facts: async () => []' : ''} } as never` : '',
      has('plans') ? 'plans: { status: async () => planStatus } as never' : '',
      has('goals') ? `goals: { view: async () => ({ activeThreadId: null, threads: [] })${turn.steering?.goal_identity ? ', chooseThread: async () => undefined, syncThread: async () => undefined' : ''} } as never` : '',
      has('harness') ? "harness: { run: async () => undefined } as never" : '',
      apps.length ? `stages: { ${apps.map((a) => `${prop(a)}: async () => proceedTurn()`).join(', ')} }` : '',
      featureRefs(turn).length === 0 || over.includes('features:') ? '' : turn.audit?.feature && featureRefs(turn).length === 1 ? 'features: { featureOn: () => true } as never' : `features: { featureOn: (id: string) => id === ${str(turn.audit?.feature ?? '')} } as never`,
      over,
    ].filter(Boolean).join(', ')} }`
  code.block(`describe(${str(`the turn ${name}`)}, () => {`, () => {
    code.push(
      "let audited: Record<string, boolean> = { claimsUnrecordedWork: false, promisesWorkNotDone: false, unverifiedOutsideFacts: false, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false }",
      'const risks: unknown[] = []',
      'const submitted: unknown[] = []',
      "let loopResult: any = { kind: 'final', content: 'the reply', sources: [] }",
      "let planStatus: unknown = null",
      'const model = () => scriptedModel([' + rules.join(', ') + '])',
      'void audited; void risks; void submitted; void loopResult; void planStatus; void model',
      '',
    )
    code.block("it('runs the stages in the order of the design and ends with the reply', async () => {", () => {
      code.push(
        'risks.length = 0',
        "loopResult = { kind: 'final', content: 'the reply', sources: [] }",
        'planStatus = null',
        `const model_ = model()`,
        `const run = await run${N}Turn({ sessionId: 's', message: 'hello' }, ${ports().replace('llm: model', 'llm: model_')})`,
        `expect(run.ran).toEqual(${lit([...ids, 'respond'])})`,
        `expect(run.result).toMatchObject({ status: 'ok'${first ? ", reply: 'the reply'" : ''} })`,
        'expect(model_.unmatched).toEqual([])',
      )
    }, '})')
    code.blank()
    if (first) {
      const stageId = turn.stages.find((s) => s.use === `loop:${first}`)!.id
      code.block(`it(${str(`a loop that waits for approval ends the turn at ${stageId}, and a later stage does not run`)}, async () => {`, () => {
        code.push(
          "loopResult = { kind: 'needs_approval', pendingActionId: 'p1', reason: 'held' }",
          `const run = await run${N}Turn({ sessionId: 's', message: 'do it' }, ${ports().replace('llm: model', 'llm: model()')})`,
          `expect(run.stage).toBe(${str(stageId)})`,
          "expect(run.result).toMatchObject({ status: 'needs_approval', pendingActionId: 'p1' })",
          `expect(run.ran.at(-1)).toBe(${str(stageId)})`,
          "loopResult = { kind: 'escalated', reason: 'stuck' }",
          `expect((await run${N}Turn({ sessionId: 's', message: 'again' }, ${ports().replace('llm: model', 'llm: model()')})).result).toMatchObject({ status: 'escalated', reason: 'stuck' })`,
          "loopResult = { kind: 'final', content: 'the reply', sources: [] }",
        )
      }, '})')
      code.blank()
    }
    if (classified && first) {
      code.block("it('a message the classifier could not read is UNKNOWN risk, which the loop is told', async () => {", () => {
        code.push(
          'risks.length = 0',
          "const broken = scriptedModel([{ when: { system: " + str(classified!.system) + ' }, reply: { fail: \'down\' } }' + (turn.audit ? ', ' + rules.slice(1).join(', ') : '') + '])',
          `const run = await run${N}Turn({ sessionId: 's', message: 'hello'${has('gate') ? ', approved: true' : ''} }, ${ports().replace('llm: model', 'llm: broken')})`,
          "expect(run.result).toMatchObject({ status: 'ok', classification: { riskLevel: 'UNKNOWN', requiresApproval: true } })",
          "expect(risks).toEqual(['UNKNOWN'])",
        )
      }, '})')
      code.blank()
    }
    if (has('gate') && first) {
      code.block("it('a message of unknown or high risk waits for a person at the gate, and goes on once they said yes', async () => {", () => {
        code.push(
          'risks.length = 0',
          "const broken = scriptedModel([{ when: { system: " + str(classified!.system) + ' }, reply: { fail: \'down\' } }' + (turn.audit ? ', ' + rules.slice(1).join(', ') : '') + '])',
          `const held = await run${N}Turn({ sessionId: 's', message: 'hello' }, ${ports().replace('llm: model', 'llm: broken')})`,
          "expect(held.result).toMatchObject({ status: 'needs_approval', classification: { riskLevel: 'UNKNOWN' } })",
          "expect(risks).toEqual([])",
          `const gone = await run${N}Turn({ sessionId: 's', message: 'hello', approved: true }, ${ports().replace('llm: model', 'llm: broken')})`,
          "expect(gone.result).toMatchObject({ status: 'ok' })",
          "expect(risks).toEqual(['UNKNOWN'])",
        )
      }, '})')
      code.blank()
    }
    if (classified?.facts && has('memory') && first) {
      code.block("it('the facts the classifier found are kept after the block was read, so the model of this turn does not see them yet', async () => {", () => {
        code.push(
          'submitted.length = 0',
          "const stated = scriptedModel([{ when: { system: " + str(classified!.system) + " }, reply: { json: { intent: " + str(classified!.intents[0]!) + ", riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false, statesDurableFacts: [{ text: 'lives in Lisbon', durable: true, confidence: 'high' }, { text: 'bad', durable: true, confidence: 'certain' }]" + judgedAnswer(turn) + " } } }" + (turn.audit ? ', ' + rules.slice(1).join(', ') : '') + '])',
          `const run = await run${N}Turn({ sessionId: 's', message: 'I live in Lisbon' }, ${ports().replace('llm: model', 'llm: stated')})`,
          "expect(run.result.status).toBe('ok')",
          "expect(submitted).toEqual([{ text: 'lives in Lisbon', source: 'model_inferred', durable: true, confidence: 'high' }])",
        )
      }, '})')
      code.blank()
    }
    if (turn.audit && first) {
      code.block("it('a reply that claims work the system did not record gets a note', async () => {", () => {
        code.push(
          'audited = { ...audited, claimsUnrecordedWork: true }',
          `const run = await run${N}Turn({ sessionId: 's', message: 'hello', actions: [] }, ${ports().replace('llm: model', 'llm: model()')})`,
          "expect(run.result.notice).toMatch(/\\[Note from the system/)",
          'audited = { ...audited, claimsUnrecordedWork: false }',
        )
      }, '})')
      code.blank()
    }
    if (has('plans')) {
      code.block("it('a plan waiting for approval ends the turn before anything runs', async () => {", () => {
        code.push(
          "planStatus = { plan: { mode: 'awaiting_approval', planApprovalId: 'plan-1' } }",
          `const run = await run${N}Turn({ sessionId: 's', message: 'go on' }, ${ports().replace('llm: model', 'llm: model()')})`,
          "expect(run.result).toMatchObject({ status: 'needs_plan_approval', planApprovalId: 'plan-1' })",
          "planStatus = null",
        )
      }, '})')
      code.blank()
    }
    if (has('memory') && first) {
      code.block("it('the memory block is given to the loop as a system message', async () => {", () => {
        code.push(
          'let seen: string[] = []',
          `const run = await run${N}Turn({ sessionId: 's', message: 'hello' }, ${ports(`loops: { ${loops.map((l) => `${prop(l)}: async (m: { role: string; content: string }[]) => { seen = m.filter((x) => x.role === 'system').map((x) => x.content); return loopResult }`).join(', ')} } as never`).replace('llm: model', 'llm: model()')})`,
          "expect(run.result.status).toBe('ok')",
          "expect(seen[0]).toContain('Lives in Lisbon')",
        )
      }, '})')
    }
    if (hasGuard(turn) || turn.gate || turn.system_blocks || hasJudgements(turn) || turn.audit?.rich_inputs) code.blank()
    optionTests(code, classified ? turn : { ...turn, classifier: undefined }, { N, ports, auditRules: rules.slice(classified ? 1 : 0), loop: first, hasGate: has('gate'), hasMemoryStage: has('memory') })
  }, '})')
  code.blank()
  void N
}

export function turnTestFile(d: Pick<AppDesign, 'turn'>, header: string): string {
  const code = new Lines()
  for (const [name, turn] of Object.entries(d.turn ?? {})) turnTests(code, name, turn)
  const names = Object.keys(d.turn ?? {})
  return assemble(header, code.toString(), [
    ...names.map((n) => value('../src/turn.js', `run${pascal(n)}Turn`)),
    ...names.map((n) => value('../src/turn.js', `create${pascal(n)}Turn`)),
    value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'proceedTurn'), value(RT, 'ApprovalMemory'), value(RT, 'RECALL_POINTER_LINE'), value(KIT, 'scriptedModel'),
  ])
}

/** The files of a design's turn; none for a design without. */
export function turnFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.turn || Object.keys(d.turn).length === 0) return []
  return [
    { path: 'src/turn.ts', content: turnFile(d, header) },
    { path: 'test/turn.test.ts', content: turnTestFile(d, header) },
  ]
}
