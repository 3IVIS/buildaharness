// What a design's `turn` becomes: src/turn.ts (the stage order as data for the turn sequencer, and one function per turn that runs it: the
// classifier, the memory block, the plan gate, the goal view, a tool loop, the reply audit and the app's own stages) and test/turn.test.ts.
// Nothing is written for a design that has no `turn`.
import type { AppDesign, DesignTurn } from '@buildaharness/flow-spec/design'
import { RT, KIT, assemble, lit, type SectionFile, type, value } from './section-support.js'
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
}

/** What one message is: an intent, how risky it is, and whether a person must approve. A failed classification is \`UNKNOWN\`, never \`LOW\`. */
export interface Classification {
  intent: string
  riskLevel: IntentRiskLevel
  riskReason: string
  requiresApproval: boolean
}

export interface TurnInput {
  sessionId: string
  message: string
  /** The conversation before this message. */
  history?: ChatMessage[]
  /** What the system recorded as carried out this turn, for the reply audit. */
  actions?: string[]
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

function turnCode(code: Lines, name: string, turn: DesignTurn): void {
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
  if (turn.classifier) {
    code.push(`const ${C}_INTENTS = ${lit(turn.classifier.intents)} as const`, `const ${C}_SCHEMA = { type: 'object', properties: { intent: { type: 'string', enum: [...${C}_INTENTS] }, riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] }, riskReason: { type: 'string' }, requiresApproval: { type: 'boolean' } }, required: ['intent', 'riskLevel', 'riskReason', 'requiresApproval'] }`, '')
  }
  code.block(`export interface ${N}TurnPorts {`, () => {
    if (turn.classifier || turn.audit) code.push('/** The model that classifies the message and audits the reply. */', 'llm: ILLMClient')
    if (loops.length) code.push('/** Runs each loop the turn uses (the generated `run<Loop>Loop`, with the app\'s ports). */', `loops: { ${loops.map((l) => `${prop(l)}: LoopRunner`).join('; ')} }`)
    if (has('memory')) code.push('memory: Pick<Memory, \'render\'>')
    if (has('plans')) code.push('plans: Pick<Plans, \'status\'>')
    if (has('goals')) code.push('goals: Pick<Goals, \'view\'>')
    if (apps.length) code.push('/** The stages the app writes. */', `stages: { ${apps.map((a) => `${prop(a)}: AppStage`).join('; ')} }`)
    if (turn.audit?.feature) code.push('features?: { featureOn(id: ' + 'SwitchId' + '): boolean }')
    if (turn.audit || turn.classifier) code.push('onUsage?: (usage: TokenUsage) => void')
  })
  code.blank()
  code.push(`/** Runs the turn \`${name}\` on one message. Ends with an answer, or at the stage that stopped it to wait. */`)
  code.block(`export function run${N}Turn(input: TurnInput, ports: ${N}TurnPorts): Promise<TurnRun<TurnResult>> {`, () => {
    code.push("const state: TurnState = { input, sources: [] }")
    code.block('const handlers: TurnStageHandlers<TurnState, TurnResult> = {', () => {
      for (const s of turn.stages) {
        const use = s.use
        const id = prop(s.id)
        if (use === 'classify') {
          code.block(`${id}: async (s) => {`, () => {
            code.push(
              `s.classification = await classifyIntent<Classification>({`,
              `  client: ports.llm,`,
              `  message: s.input.message,`,
              `  system: ${str(turn.classifier!.system)},`,
              `  schema: ${C}_SCHEMA,`,
              `  ...(ports.onUsage ? { onUsage: ports.onUsage } : {}),`,
              `  read: (parsed) => {`,
              `    const p = parsed as Record<string, unknown>`,
              `    if (!${C}_INTENTS.includes(p.intent as never) || !['LOW', 'MEDIUM', 'HIGH'].includes(p.riskLevel as string) || typeof p.riskReason !== 'string' || typeof p.requiresApproval !== 'boolean') return null`,
              `    return { intent: p.intent as string, riskLevel: p.riskLevel as IntentRiskLevel, riskReason: p.riskReason, requiresApproval: p.requiresApproval }`,
              `  },`,
              `  failSafe: (cause) => ({ intent: ${C}_INTENTS[0], ...failSafeRisk('The message could not be classified', cause) }),`,
              `})`,
              'return proceedTurn()',
            )
          }, '},')
        } else if (use === 'memory') {
          code.block(`${id}: async (s) => {`, () => code.push('s.memoryBlock = (await ports.memory.render()).block', 'return proceedTurn()'), '},')
        } else if (use === 'plans') {
          code.block(`${id}: async (s) => {`, () => {
            code.push("const status = await ports.plans.status(s.input.sessionId)", "if (status?.plan.mode === 'awaiting_approval' && status.plan.planApprovalId) return finishTurn({ status: 'needs_plan_approval', planApprovalId: status.plan.planApprovalId, reason: 'A plan is waiting for your yes.' })", 'return proceedTurn()')
          }, '},')
        } else if (use === 'goals') {
          code.block(`${id}: async (s) => {`, () => code.push('s.goals = await ports.goals.view(s.input.sessionId)', 'return proceedTurn()'), '},')
        } else if (use.startsWith('loop:')) {
          const loop = use.slice(5)
          code.block(`${id}: async (s) => {`, () => {
            code.push(
              `const result = await ports.loops[${str(loop)}](messagesOf(s), { ...(s.classification ? { risk: s.classification.riskLevel } : {}) })`,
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
              `const audit = await auditReply({ userMessage: s.input.message, reply: s.reply, actions, sourcesRead: s.sources.map((x) => x.tool), lookupUnavailable: false }, ports.llm, { audit: ${str(turn.audit!.audit_prompt)}, responds: ${str(turn.audit!.responds_prompt)} }, { checkNonAnswer: true, ...(ports.onUsage ? { onUsage: ports.onUsage } : {}) })`,
              's.notice = replyAuditNotice(audit, actions)',
              'return proceedTurn()',
            )
          }, '},')
        } else if (use.startsWith('app:')) {
          code.push(`${id}: (s) => ports.stages[${str(use.slice(4))}](s),`)
        }
      }
      code.push("respond: async (s) => finishTurn({ status: 'ok', reply: s.reply ?? '', ...(s.notice ? { notice: s.notice } : {}), ...(s.classification ? { classification: s.classification } : {}) }),")
    }, '}')
    code.push(`return runTurnStages(${C}_TURN, handlers, state)`)
  })
  code.blank()
}

export function turnFile(d: Pick<AppDesign, 'turn' | 'features' | 'loops'>, header: string): string {
  const code = new Lines()
  code.push(CORE, '')
  for (const [name, turn] of Object.entries(d.turn ?? {})) turnCode(code, name, turn)
  const text = code.toString()
  return assemble(header, text, [
    value(RT, 'auditReply'), value(RT, 'classifyIntent'), value(RT, 'failSafeRisk'), value(RT, 'finishTurn'), value(RT, 'proceedTurn'), value(RT, 'replyAuditNotice'), value(RT, 'runTurnStages'),
    type(RT, 'ChatMessage'), type(RT, 'GoalGraphView'), type(RT, 'ILLMClient'), type(RT, 'IntentRiskLevel'), type(RT, 'TokenUsage'), type(RT, 'TurnDesign'), type(RT, 'TurnRun'), type(RT, 'TurnStageHandlers'), type(RT, 'TurnStageOutcome'),
    type('./memory.js', 'Memory'), type('./plans.js', 'Plans'), type('./goals.js', 'Goals'), type('./features.js', 'SwitchId'),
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
  if (turn.classifier) rules.push(`{ when: { system: ${str(turn.classifier.system)} }, reply: { json: { intent: ${str(turn.classifier.intents[0]!)}, riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false } } }`)
  if (turn.audit) rules.push(`{ when: { system: ${str(turn.audit.audit_prompt)} }, reply: { json: audited } }`, `{ when: { system: ${str(turn.audit.responds_prompt)} }, reply: { json: { respondsToMessage: true } } }`)
  const ports = (over = ''): string =>
    `{ ${[
      turn.classifier || turn.audit ? 'llm: model' : '',
      loops.length && !over.startsWith('loops') ? `loops: { ${loops.map((l) => `${prop(l)}: async (_m, c) => { risks.push(c.risk); return loopResult }`).join(', ')} }` : '',
      has('memory') ? "memory: { render: async () => ({ block: 'Known facts about the user:\\n- Lives in Lisbon', shown: [], droppedCount: 0 }) } as never" : '',
      has('plans') ? 'plans: { status: async () => planStatus } as never' : '',
      has('goals') ? "goals: { view: async () => ({ activeThreadId: null, threads: [] }) } as never" : '',
      apps.length ? `stages: { ${apps.map((a) => `${prop(a)}: async () => proceedTurn()`).join(', ')} }` : '',
      turn.audit?.feature ? 'features: { featureOn: () => true } as never' : '',
      over,
    ].filter(Boolean).join(', ')} }`
  code.block(`describe(${str(`the turn ${name}`)}, () => {`, () => {
    code.push(
      "let audited: Record<string, boolean> = { claimsUnrecordedWork: false, promisesWorkNotDone: false, unverifiedOutsideFacts: false, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false }",
      'const risks: unknown[] = []',
      "let loopResult: any = { kind: 'final', content: 'the reply', sources: [] }",
      "let planStatus: unknown = null",
      'const model = () => scriptedModel([' + rules.join(', ') + '])',
      'void audited; void risks; void loopResult; void planStatus; void model',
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
    if (turn.classifier && first) {
      code.block("it('a message the classifier could not read is UNKNOWN risk, which the loop is told', async () => {", () => {
        code.push(
          'risks.length = 0',
          "const broken = scriptedModel([{ when: { system: " + str(turn.classifier!.system) + ' }, reply: { fail: \'down\' } }' + (turn.audit ? ', ' + rules.slice(1).join(', ') : '') + '])',
          `const run = await run${N}Turn({ sessionId: 's', message: 'hello' }, ${ports().replace('llm: model', 'llm: broken')})`,
          "expect(run.result).toMatchObject({ status: 'ok', classification: { riskLevel: 'UNKNOWN', requiresApproval: true } })",
          "expect(risks).toEqual(['UNKNOWN'])",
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
    value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'proceedTurn'), value(KIT, 'scriptedModel'),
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
