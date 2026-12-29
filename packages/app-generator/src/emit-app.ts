// A chat design's entry point (`chat_app`): what runs the turn. The generator writes
//   src/chat.ts        createChat(deps): ask (runs the turn), approve / decline (answer a held call and carry the loop on), confirm-fact and
//                      reject-fact (the facts waiting for a yes); the model is the capped client; the memory is gated by its feature;
//   src/chat-hooks.ts  YOURS: the bodies of the tools (and the hooks of a held shell command, email, or a hand-written approval). Written once,
//                      never overwritten, listed by --check like a custom action;
//   src/chat-assembly.ts  `buildOptions` (the shared `defineAssembly`: the chat's deps from the configuration and what the surface supplies) and
//                      `chatPlatform` (what the app hands the surface's side of it), so a window and a command line assemble the chat one way;
//   src/actions/*.ts   the actions over createChat, so the command line, the app session and the cases all run the same code;
//   test/chat.test.ts  and test/cases.test.ts (the design's cases, driving the chat).
// Nothing here is written for a design without `chat_app`.
import { wiresTexts } from './emit-write-parts.js'
import type { AppDesign, DesignTurn } from '@buildaharness/flow-spec/design'
import type { ActionCode } from './flow.js'
import { chatDecisions } from './emit-tools.js'
import { folderToolNames, folderToolsFile } from './emit-folder-tools.js'
import { featureRefs, judgedAnswer } from './emit-turn-options.js'
import { KIT, RT, assemble, lit, type, value } from './section-support.js'
import { casesTestFile } from './emit-tests.js'
import type { Model } from './model.js'
import { camel, oneLine, pascal, prop, str } from './text.js'

export interface AppFile {
  path: string
  content: string
  /** Written once and the person's to change. */
  yours?: true
}

/** The facts of a chat design the writers below share. */
function facts(d: AppDesign) {
  const c = d.chat_app!
  const turn = d.turn![c.turn]!
  const tools = d.tools ?? {}
  const loops = [...new Set(turn.stages.map((s) => s.use).filter((u) => u.startsWith('loop:')).map((u) => u.slice(5)))]
  const toolsOf = (names: string[]): string[] => [...new Set(names.flatMap((n) => d.loops![n]!.tools))]
  // A loop is "paused" (approve and decline carry it on) only when a tool of it is held: a loop with a pause store and read-only tools never waits.
  const paused = loops.find((n) => d.loops?.[n]?.pause && toolsOf([n]).some((t) => tools[t]?.stage))
  const used = toolsOf(loops)
  const staged = used.filter((t) => tools[t]?.stage)
  const plain = used.filter((t) => !tools[t]?.stage)
  const folder = plain.filter((t) => tools[t]?.folder)
  const hooked = plain.filter((t) => !tools[t]?.folder)
  const appStaged = staged.filter((t) => tools[t]!.stage!.app !== undefined)
  const decisions = chatDecisions(d)
  const hooks = { shell: decisions.find((x) => x.def.operation === 'shell'), email: decisions.find((x) => x.def.operation === 'email') }
  return {
    c,
    turn,
    N: pascal(c.turn),
    loops,
    paused,
    used,
    staged,
    plain,
    folder,
    hooked,
    appStaged,
    decisions,
    hooks,
    memory: turn.stages.some((s) => s.use === 'memory') && d.memory !== undefined,
    gate: turn.stages.some((s) => s.use === 'gate'),
    plans: d.plans !== undefined,
    goals: d.goals !== undefined,
    untrusted: used.some((t) => tools[t]?.output === 'untrusted'),
    featured: featureRefs(turn).length > 0,
    apps: [...new Set(turn.stages.map((s) => s.use).filter((u) => u.startsWith('app:')).map((u) => u.slice(4)))],
    guard: turn.guard,
  }
}

type Scalar = { type: string; description?: string }

/** The built-in actions of a chat app: what each takes, so the command line and the session know them. */
function chatActionSpecs(d: AppDesign): { name: string; description: string; inputs: Record<string, Scalar>; required: string[]; call: string; fn: string }[] {
  const f = facts(d)
  const specs: ReturnType<typeof chatActionSpecs> = [
    {
      name: 'ask',
      description: 'Ask the assistant one message (runs one turn).',
      inputs: { message: { type: 'string', description: 'What to ask.' }, ...(f.gate ? { approved: { type: 'boolean', description: 'Say yes to a message that waits for it (an unknown or high risk).' } } : {}) },
      required: ['message'],
      call: f.gate ? 'deps.chat.ask(input.message, { approved: input.approved === true })' : 'deps.chat.ask(input.message)',
      fn: 'ask',
    },
  ]
  if (f.paused) {
    specs.push(
      { name: 'approve', description: 'Say yes to a call the assistant proposed, carry it out, and let the assistant carry on.', inputs: { id: { type: 'string', description: 'The id shown with the proposal.' } }, required: ['id'], call: 'deps.chat.approve(input.id)', fn: 'approve' },
      { name: 'decline', description: 'Say no to a call the assistant proposed: nothing is done, and the assistant carries on knowing that.', inputs: { id: { type: 'string', description: 'The id shown with the proposal.' } }, required: ['id'], call: 'deps.chat.decline(input.id)', fn: 'decline' },
    )
  }
  if (d.memory) {
    specs.push(
      { name: 'confirm-fact', description: 'Keep the fact that is waiting for a yes at this number (0 first).', inputs: { index: { type: 'integer', description: 'The number shown with the waiting fact.' } }, required: ['index'], call: 'deps.chat.confirmFact(input.index)', fn: 'confirmFact' },
      { name: 'reject-fact', description: 'Drop the fact that is waiting for a yes at this number (0 first).', inputs: { index: { type: 'integer', description: 'The number shown with the waiting fact.' } }, required: ['index'], call: 'deps.chat.rejectFact(input.index)', fn: 'rejectFact' },
    )
  }
  if (d.plans) {
    const id = { id: { type: 'string', description: 'The approval id shown with the plan.' } }
    specs.push(
      { name: 'plan-show', description: 'Show the plan: its steps, how far it is, and what waits for a yes.', inputs: {}, required: [], call: 'deps.chat.planShow()', fn: 'planShow' },
      { name: 'plan-add', description: 'Draft a plan and put it up for a yes. Nothing runs until it is approved.', inputs: { criteria: { type: 'string', description: 'What done looks like.' }, steps: { type: 'string', description: 'The steps, separated by semicolons (default: one step, the criteria).' } }, required: ['criteria'], call: 'deps.chat.planAdd(input.criteria, input.steps)', fn: 'planAdd' },
      { name: 'plan-approve', description: 'Say yes to the plan that is waiting.', inputs: id, required: ['id'], call: "deps.chat.planDecide(input.id, 'approve')", fn: 'planApprove' },
      { name: 'plan-decline', description: 'Say no to the plan that is waiting: it is dropped.', inputs: id, required: ['id'], call: "deps.chat.planDecide(input.id, 'decline')", fn: 'planDecline' },
      { name: 'plan-done', description: 'Mark one step of the approved plan as done.', inputs: { step: { type: 'string', description: 'The step id shown in the plan (s1, s2, ...).' } }, required: ['step'], call: 'deps.chat.planDone(input.step)', fn: 'planDone' },
    )
  }
  if (d.goals) {
    const id = { id: { type: 'string', description: 'The goal id shown in the list.' } }
    specs.push(
      { name: 'goal-list', description: 'List the goals, how far each is, and which has focus.', inputs: {}, required: [], call: 'deps.chat.goalList()', fn: 'goalList' },
      { name: 'goal-add', description: 'Add a goal. It waits its turn unless it is given focus now.', inputs: { text: { type: 'string', description: 'What the goal is.' }, focus: { type: 'boolean', description: 'Give it focus now (the goal that had it is paused).' } }, required: ['text'], call: 'deps.chat.goalAdd(input.text, input.focus === true)', fn: 'goalAdd' },
      { name: 'goal-focus', description: 'Give a goal focus.', inputs: id, required: ['id'], call: 'deps.chat.goalFocus(input.id)', fn: 'goalFocus' },
      { name: 'goal-abandon', description: 'Drop a goal.', inputs: id, required: ['id'], call: 'deps.chat.goalAbandon(input.id)', fn: 'goalAbandon' },
    )
  }
  return specs
}

/** The names the chat app makes actions of. */
export const chatActionNames = (d: AppDesign): string[] => (d.chat_app ? chatActionSpecs(d).map((s) => s.name) : [])

/** The actions of a chat app, as the rest of the generator reads actions. */
export function chatActions(d: AppDesign, header: string): ActionCode[] {
  if (!d.chat_app) return []
  return chatActionSpecs(d).map((spec): ActionCode => {
    const Pascal = pascal(spec.name)
    const fields = Object.entries(spec.inputs).map(([k, p]) => `${prop(k)}: ${p.type === 'integer' ? 'z.number().int()' : `z.${p.type}()`}${spec.required.includes(k) ? '' : '.optional()'}`)
    const text = `${header}

import { z } from 'zod'
import type { ActionSpec } from '@buildaharness/runtime'
import type { Chat, ChatResult } from '../chat.js'

const Input = z.object({ ${fields.join(', ')} }).strict()

export interface ${Pascal}Deps {
  /** The chat app (\`createChat\`). */
  chat: Chat
}

/** What the action gives back: the turn's status, the reply and what waits for a yes. */
export type ${Pascal}Result = ChatResult

/** ${oneLine(spec.description)} */
export function ${camel(spec.name)}(deps: ${Pascal}Deps): ActionSpec<z.infer<typeof Input>, ${Pascal}Result> {
  return {
    input: Input,
    stop: 'soft',
    takesMessages: false,
    async run(${Object.keys(spec.inputs).length ? 'input' : ''}) {
      return ${spec.call}
    },
  }
}
`
    return {
      name: spec.name,
      description: spec.description,
      stop: 'soft',
      inputs: spec.inputs,
      file: `actions/${spec.name}.ts`,
      fn: camel(spec.name),
      Pascal,
      deps: [{ key: 'chat', type: 'Chat', wire: 'chat' }],
      returns: [],
      chat: true,
      text,
    }
  })
}

// -- src/chat.ts -------------------------------------------------------------------------------------------------------------------

export function chatFile(m: Model, header: string): string {
  const d = m.d
  const f = facts(d)
  const { c, turn, N } = f
  const hasFeatures = m.hasFeatures
  const feature = d.memory?.feature
  const workspace = c.workspace_setting
  const toolUnion = f.plain.length ? f.plain.map(str).join(' | ') : 'never'
  const hookUnion = f.hooked.length ? f.hooked.map(str).join(' | ') : 'never'
  const both = f.decisions.length > 0 && f.appStaged.length > 0
  const hasHeld = f.decisions.length > 0 || f.appStaged.length > 0
  const out: string[] = []
  const push = (...lines: string[]): void => void out.push(...lines)

  push(
    '/** What a turn, or the answer to a held call, gives back. */',
    'export interface ChatResult {',
    "  /** `ok` for an answer; `needs_approval`, `escalated` or `spend_cap` when the turn stopped; `gone` or `not_found` when there was nothing to answer. */",
    '  status: string',
    '  reply?: string',
    '  /** A note from the reply audit, to show next to the reply. */',
    '  notice?: string',
    '  reason?: string',
    '  /** The id a held call waits under: answer it with `approve` or `decline`. */',
    '  pendingActionId?: string',
    '  riskLevel?: string',
    '  requiresApproval?: boolean',
    ...(f.memory ? ['  /** The facts waiting for a yes, in order: `confirm-fact` or `reject-fact` takes the number. */', '  waitingFacts?: string[]'] : []),
    ...(f.plans || f.goals ? ['  /** What a plan or goal action shows, one line each. */', '  lines?: string[]'] : []),
    '}',
    '',
    '/** What a person\'s answer to a held call did. */',
    "export type ChatAnswer = { status: 'applied'; text: string } | { status: 'declined' } | { status: 'gone' } | { status: 'failed'; error: string } | { status: 'changed'; reason: string }",
    '',
    '/**',
    ' * What the app supplies: the bodies of the tools the model may call (`src/chat-hooks.ts` is yours to write), and what carries out a held call.',
    ' * A tool that is held for a yes has no body here: the approval does the work after the yes.',
    ' */',
    'export interface ChatHooks {',
    `  tools: Record<${hookUnion}, ToolBody>`,
  )
  if (f.apps.length) push('  /** The stages of the turn the app writes (`app:<name>`): each goes on with `proceedTurn()` or ends the turn. */', `  stages: { ${f.apps.map((a) => `${prop(a)}: AppStage`).join('; ')} }`)
  if (f.appStaged.length) {
    push(
      `  /** Holds a call of ${f.appStaged.map(str).join(', ')} for a person (the design says the app writes this approval), and carries it out on a yes. */`,
      '  held: { stage: StageCall; answer(id: string, approved: boolean): Promise<ChatAnswer> }',
    )
  }
  if (f.hooks.shell || f.hooks.email) push('  /** Carries out what was approved. */', '  approvals: ChatApprovalHooks')
  push('}', '')
  push(
    'export interface ChatDeps {',
    '  config: Config',
    '  fs: FsBackend',
    "  /** Small saved values: the paused run, the facts, the spending total. */",
    '  settings: SettingsStore',
    ...(hasFeatures ? ["  /** The design's features. */", '  features: Features'] : []),
    '  /** The model behind the spending cap; made on first use. */',
    '  model: () => Promise<Model>',
    '  hooks: ChatHooks',
    ...(c.gates?.length ? ['  /** Tools this surface switched off (see `chat_app.gates`): a call is refused. */', `  withhold?: readonly (${toolUnion})[]`] : []),
    '}',
    '',
    `const SESSION = ${str('cli')}`,
    ...(f.plans || f.goals ? ['', "/** The app's small saved values as the key-value store the plan and goal parts keep their records in. */", 'const memoryOver = (store: SettingsStore): MemoryAdapter => ({', '  get: (key) => store.getSetting(key),', '  set: (key, value) => store.setSetting(key, value),', '  search: async () => [],', '  delete: (key) => store.setSetting(key, undefined),', '})'] : []),
    ...(f.guard ? [`/** What was carried out after a yes, kept for the session: the reply check reads it, so a real action is not taken for a claim that has no record. */`, `const APPLIED_KEY = ${str(`${d.identity.id}:applied-actions`)}`] : []),
    '',
  )
  if (f.staged.length) {
    push('/** A tool that is held for a yes is never run by the loop. */')
    push(`const NOT_RUN = (tool: string): ToolBody => async () => { throw new Error(\`\${tool} is held for approval and is never run by the loop\`) }`, '')
  }
  if (c.gates?.length) push('/** A tool the surface switched off is never run: the loop is told so. */', "const SWITCHED_OFF = (tool: string): ToolBody => async () => { throw new Error(`${tool} is switched off on this surface`) }", '')
  push('export function createChat(deps: ChatDeps) {')
  if (hasFeatures) push('  const featureSet = (): Promise<FeatureSet> => loadFeatureSet(deps.features)')
  if (f.guard) push(`  const turn = create${N}Turn()`, `  const applied = async (): Promise<string[]> => ((await deps.settings.getSetting(APPLIED_KEY)) as string[] | undefined) ?? []`, `  const recordApplied = async (text: string): Promise<void> => deps.settings.setSetting(APPLIED_KEY, [...(await applied()), text])`)
  if (f.decisions.length) {
    push(
      '  let held: ChatApprovals | undefined',
      '  const approvals = (): ChatApprovals => {',
      `    if (!held) held = createChatApprovals({ fs: deps.fs, workspace: workspaceOf(deps.config)${f.hooks.shell || f.hooks.email ? ', hooks: deps.hooks.approvals' : ''} })`,
      '    return held',
      '  }',
    )
  }
  const stageBody = both ? `(call, decision) => (decision in HELD_ACTIONS ? approvals().stage(call, decision) : deps.hooks.held.stage(call, decision))` : f.decisions.length ? '(call, decision) => approvals().stage(call, decision)' : '(call, decision) => deps.hooks.held.stage(call, decision)'
  if (hasHeld) {
    push(`  const stage: StageCall = ${stageBody}`)
    if (both) push('  const answerHeld = async (id: string, yes: boolean): Promise<ChatAnswer> => {', '    const answer = await approvals().answer(id, yes)', "    return answer.status === 'gone' ? deps.hooks.held.answer(id, yes) : answer", '  }')
    else if (f.decisions.length) push('  const answerHeld = (id: string, yes: boolean): Promise<ChatAnswer> => approvals().answer(id, yes)')
    else push('  const answerHeld = (id: string, yes: boolean): Promise<ChatAnswer> => deps.hooks.held.answer(id, yes)')
  }
  push(`  const bodies = { ${f.folder.length ? `...createFolderTools({ config: deps.config, fs: deps.fs${f.folder.some((t) => d.tools![t]!.folder!.annotate) ? ', model: deps.model' : ''} }), ` : ''}...deps.hooks.tools${f.staged.map((t) => `, ${prop(t)}: NOT_RUN(${str(t)})`).join('')}${c.gates?.length ? ', ...Object.fromEntries((deps.withhold ?? []).map((t) => [t, SWITCHED_OFF(t)]))' : ''} } as Record<ToolName, ToolBody>`)
  push('', `  /** The ports of a loop: the model behind the cap, the tool bodies, where a held call is kept and what holds it. */`)
  const portsOf = (loop: string): string => {
    const L = pascal(loop)
    const l = d.loops![loop]!
    const staged = l.tools.some((t) => d.tools![t]?.stage)
    return `(${hasFeatures ? 'features: FeatureSet, ' : ''}model: Model, risk?: ${L}LoopPorts['risk']): ${L}LoopPorts => ({ llm: model.llm, tools: bodies, ${staged ? 'stage, ' : ''}${l.pause ? 'pause: deps.settings, ' : ''}${hasFeatures ? 'features, ' : ''}${f.untrusted ? 'systemExtra: `\\n\\n${UNTRUSTED_CONTENT_PROMPT}`, ' : ''}...(risk ? { risk } : {}) })`
  }
  for (const loop of f.loops) push(`  const ${camel(loop)}Ports = ${portsOf(loop)}`)
  push(
    '',
    '  const describe = async (r: { status: string; reply?: string; notice?: string; reason?: string; pendingActionId?: string; classification?: { riskLevel: string; requiresApproval: boolean } }): Promise<ChatResult> => {',
    '    const out: ChatResult = { status: r.status }',
    '    if (r.reply !== undefined) out.reply = r.reply',
    '    if (r.notice) out.notice = r.notice',
    '    if (r.reason) out.reason = r.reason',
    '    if (r.pendingActionId) out.pendingActionId = r.pendingActionId',
    '    if (r.classification) {',
    '      out.riskLevel = r.classification.riskLevel',
    '      out.requiresApproval = r.classification.requiresApproval',
    '    }',
    '    return out',
    '  }',
    '',
    '  const guarded = async (work: () => Promise<ChatResult>): Promise<ChatResult> => {',
    '    try {',
    '      return await work()',
    '    } catch (e) {',
    "      if (e instanceof SpendCapReachedError) return { status: 'spend_cap', reason: e.message }",
    '      throw e',
    '    }',
    '  }',
    '',
  )
  if (f.paused) {
    push(
      '  const fromLoop = (loop: LoopResult): Promise<ChatResult> =>',
      "    describe(loop.kind === 'final' ? { status: 'ok', reply: loop.content } : loop.kind === 'needs_approval' ? { status: 'needs_approval', pendingActionId: loop.pendingActionId, reason: loop.reason } : { status: 'escalated', reason: loop.reason })",
      '',
    )
  }
  if (f.memory) {
    const on = feature ? `(await featureSet()).featureOn(${str(feature)} as never)` : 'true'
    push(
      '  const memoryOf = async () => createMemory({ store: deps.settings' + (hasFeatures ? ', features: await featureSet()' : '') + ' })',
      '  /** The facts waiting for a yes, shown with the answer so a person can say which. Nothing while the memory is off. */',
      `  const waiting = async (): Promise<string[]> => ((${on}) ? (await (await memoryOf()).pending()).map((x) => x.text) : [])`,
      '',
    )
  }
  if (f.plans) {
    push(
      `  const plansOf = async () => createPlans({ memory: memoryOver(deps.settings)${hasFeatures ? ', features: await featureSet()' : ''} })`,
      '  /** Runs a plan action: plans being off and a plan the part refuses are answered in words, never thrown. */',
      '  const planWork = async (work: (plans: Plans) => Promise<ChatResult>): Promise<ChatResult> => {',
      '    try {',
      '      return await work(await plansOf())',
      '    } catch (e) {',
      '      if (e instanceof PlansOffError) return { status: \'off\', reason: e.message }',
      '      if (e instanceof Error) return { status: \'refused\', reason: e.message }',
      '      throw e',
      '    }',
      '  }',
      '  const planLines = (plan: PlanRecord, text: string): string[] => [text, ...(plan.mode === \'awaiting_approval\' && plan.planApprovalId ? [`To go ahead: plan-approve --id ${plan.planApprovalId}. To refuse: plan-decline --id ${plan.planApprovalId}.`] : [])]',
      '',
    )
  }
  if (f.goals) {
    push(
      `  const goalsOf = async () => createGoals({ memory: memoryOver(deps.settings)${hasFeatures ? ', features: await featureSet()' : ''} })`,
      '  /** Runs a goal action: goals being off is answered in words, never thrown. */',
      '  const goalWork = async (work: (goals: Goals) => Promise<ChatResult>): Promise<ChatResult> => {',
      '    try {',
      '      return await work(await goalsOf())',
      '    } catch (e) {',
      '      if (e instanceof GoalsOffError) return { status: \'off\', reason: e.message }',
      '      throw e',
      '    }',
      '  }',
      '',
    )
  }
  push('  return {', '    /** One turn on one message: what the design\'s turn does, with the model behind the spending cap. */')
  const asked = f.gate ? 'async ask(message: string, options: { approved?: boolean } = {}): Promise<ChatResult> {' : 'async ask(message: string): Promise<ChatResult> {'
  push(`    ${asked}`, '      return guarded(async () => {')
  if (hasFeatures) push('        const features = await featureSet()')
  push('        const model = await deps.model()')
  const input = `{ sessionId: SESSION, message${f.gate ? ', ...(options.approved ? { approved: true } : {})' : ''}${f.guard ? ', actions: await applied()' : ''} }`
  const ports: string[] = []
  if (turn.classifier || turn.audit) ports.push('llm: model.llm')
  ports.push(`loops: { ${f.loops.map((l) => `${prop(l)}: (messages, ctx) => run${pascal(l)}Loop(messages, ${camel(l)}Ports(${hasFeatures ? 'features, ' : ''}model, ctx.risk))`).join(', ')} }`)
  if (f.memory) ports.push('memory: await memoryOf()')
  if (f.featured) ports.push('features')
  if (f.apps.length) ports.push('stages: deps.hooks.stages')
  if (f.guard) push(`        const run = { result: await turn.run(${input}, { ${ports.join(', ')} }) }`)
  else push(`        const run = await run${N}Turn(${input}, { ${ports.join(', ')} })`)
  if (f.memory) push('        const result = await describe(run.result)', '        const facts = await waiting()', '        return facts.length ? { ...result, waitingFacts: facts } : result')
  else push('        return describe(run.result)')
  push('      })', '    },')
  if (f.paused) {
    const P = pascal(f.paused)
    const carry = (outcome: string): string => `fromLoop(await resume${P}Loop(id, ${outcome}, ${camel(f.paused!)}Ports(${hasFeatures ? 'await featureSet(), ' : ''}await deps.model())))`
    push(
      '    /** A yes: the held call is carried out, then the paused loop carries on knowing what came of it. */',
      '    approve(id: string): Promise<ChatResult> {',
      '      return guarded(async () => {',
      '        const answer = await answerHeld(id, true)',
      "        if (answer.status === 'gone') return { status: 'gone', pendingActionId: id, reason: 'Nothing is waiting under that id.' }",
      '        // What would be done changed since it was shown: it is shown again, and the loop keeps waiting for the answer.',
      "        if (answer.status === 'changed') return { status: 'needs_approval', pendingActionId: id, reason: answer.reason }",
      ...(f.guard ? ["        if (answer.status === 'applied') await recordApplied(answer.text)"] : []),
      "        const outcome = answer.status === 'applied' ? answer.text : answer.status === 'failed' ? `The action failed: ${answer.error}` : 'The person declined. Nothing was done.'",
      `        return ${carry('outcome')}`,
      '      })',
      '    },',
      '    /** A no: nothing is done; the loop carries on knowing that. */',
      '    decline(id: string): Promise<ChatResult> {',
      '      return guarded(async () => {',
      "        if ((await answerHeld(id, false)).status === 'gone') return { status: 'gone', pendingActionId: id, reason: 'Nothing is waiting under that id.' }",
      `        return ${carry("'The person declined. Nothing was done.'")}`,
      '      })',
      '    },',
    )
  }
  if (f.memory) {
    push(
      '    /** Keeps the waiting fact at this number (0 first). */',
      "    async confirmFact(index: number): Promise<ChatResult> {",
      "      return { status: (await (await memoryOf()).confirm(index)) ? 'ok' : 'not_found' }",
      '    },',
      '    /** Drops the waiting fact at this number (0 first). */',
      "    async rejectFact(index: number): Promise<ChatResult> {",
      "      return { status: (await (await memoryOf()).reject(index)) ? 'ok' : 'not_found' }",
      '    },',
      '    /** The memory, for a screen or a test that lists the facts. */',
      '    memory: memoryOf,',
    )
  }
  if (f.plans) {
    push(
      '    /** The plan, how far it is, and what waits for a yes. */',
      '    planShow(): Promise<ChatResult> {',
      '      return planWork(async (plans) => {',
      '        const status = await plans.status(SESSION)',
      "        return status ? { status: 'ok', lines: planLines(status.plan, status.text) } : { status: 'not_found', reason: 'There is no plan yet. Draft one with: plan-add' }",
      '      })',
      '    },',
      '    /** Drafts a plan from its steps (separated by semicolons or lines; none given: one step, the criteria) and puts it up for a yes. */',
      '    planAdd(criteria: string, steps?: string): Promise<ChatResult> {',
      '      return planWork(async (plans) => {',
      '        const listed = (steps ?? \'\').split(/[;\\n]/).map((s) => s.trim()).filter((s) => s !== \'\')',
      '        await plans.draft(SESSION, { successCriteria: criteria, templateName: criteria, steps: (listed.length ? listed : [criteria]).map((description, i) => ({ id: `s${i + 1}`, description })) })',
      '        const staged = await plans.stage(SESSION)',
      "        return { status: 'ok', lines: planLines(staged, formatPlanProgress(staged)) }",
      '      })',
      '    },',
      '    /** A person\'s answer to the plan that is waiting. */',
      "    planDecide(id: string, decision: 'approve' | 'decline'): Promise<ChatResult> {",
      '      return planWork(async (plans) => {',
      '        const answer = await plans.resolve(SESSION, { planApprovalId: id, decision })',
      "        if (answer.kind === 'stale') return { status: 'gone', reason: 'No plan is waiting under that id.' }",
      "        if (answer.kind === 'approved') return { status: 'ok', lines: ['The plan is approved.', ...((await plans.status(SESSION))?.text.split('\\n') ?? [])] }",
      "        if (answer.kind === 'declined') return { status: 'ok', lines: ['The plan was declined and dropped.'] }",
      "        return { status: 'refused', reason: 'The plan could not be changed.' }",
      '      })',
      '    },',
      '    /** Marks one step of the plan as done; the plan is done once every step is. */',
      '    planDone(step: string): Promise<ChatResult> {',
      '      return planWork(async (plans) => {',
      '        const status = await plans.status(SESSION)',
      "        if (!status) return { status: 'not_found', reason: 'There is no plan yet. Draft one with: plan-add' }",
      "        if (status.plan.mode !== 'active') return { status: 'refused', reason: `The plan is ${status.plan.mode}: only an approved plan has steps to do.` }",
      "        if (!status.plan.tasks.some((t) => t.id === step)) return { status: 'not_found', reason: `The plan has no step ${step}.` }",
      "        await plans.recordRun(SESSION, [{ id: step, status: 'COMPLETE' }])",
      "        return { status: 'ok', lines: (await plans.status(SESSION))!.text.split('\\n') }",
      '      })',
      '    },',
    )
  }
  if (f.goals) {
    push(
      '    /** Each goal, how far it is, and which has focus. */',
      '    goalList(): Promise<ChatResult> {',
      '      return goalWork(async (goals) => {',
      '        const view = await goals.view(SESSION)',
      "        if (view.threads.length === 0) return { status: 'ok', lines: ['There are no goals yet. Add one with: goal-add'] }",
      "        return { status: 'ok', lines: view.threads.map((t) => `${t.isActive ? '*' : ' '} ${t.id} [${t.status}] ${t.successCriteria} (${t.tasks.complete}/${t.tasks.total} steps done)`) }",
      '      })',
      '    },',
      '    /** A new goal: it waits its turn, or takes focus at once (the goal that had it is paused). */',
      '    goalAdd(text: string, focus: boolean): Promise<ChatResult> {',
      '      return goalWork(async (goals) => {',
      '        await (focus ? goals.start(SESSION, text) : goals.add(SESSION, text))',
      "        return { status: 'ok', lines: ['The goal is added.'] }",
      '      })',
      '    },',
      '    goalFocus(id: string): Promise<ChatResult> {',
      '      return goalWork(async (goals) => ((await goals.focus(SESSION, id)) ? { status: \'ok\', lines: [`${id} has focus.`] } : { status: \'refused\', reason: `${id} cannot take focus: it is done, dropped, blocked or not a goal.` }))',
      '    },',
      '    goalAbandon(id: string): Promise<ChatResult> {',
      '      return goalWork(async (goals) => {',
      '        await goals.abandon(SESSION, id)',
      "        return { status: 'ok', lines: [`${id} is dropped.`] }",
      '      })',
      '    },',
    )
  }
  push('  }', '}', '', 'export type Chat = ReturnType<typeof createChat>', '')
  // what a person reads
  push(
    '/** What a result says, one line each, for the command line. */',
    'export function chatLines(r: ChatResult): string[] {',
    '  const lines: string[] = []',
    '  if (r.reply) lines.push(r.reply)',
    '  if (r.notice) lines.push(r.notice)',
    "  if (r.status === 'needs_approval') {",
    "    lines.push(r.reason ?? 'This waits for a yes.')",
    f.paused
      ? "    lines.push(r.pendingActionId ? `To go ahead: approve --id ${r.pendingActionId}. To refuse: decline --id ${r.pendingActionId}.` : 'To go ahead, ask again with --approved.')"
      : "    lines.push('To go ahead, ask again with --approved.')",
    "  } else if (r.status === 'escalated') lines.push(`Stopped: ${r.reason ?? 'the assistant could not finish'}`)",
    "  else if (r.status === 'spend_cap') lines.push(r.reason ?? 'The spending cap was reached.')",
    "  else if (r.status === 'gone') lines.push(r.reason ?? 'Nothing is waiting.')",
    "  else if (r.status === 'not_found') lines.push(r.reason ?? 'There is nothing at that number.')",
    ...(f.plans || f.goals ? ["  else if (r.status === 'off' || r.status === 'refused') lines.push(r.reason ?? 'That is not possible now.')", '  lines.push(...(r.lines ?? []))'] : []),
    ...(f.memory ? ['  ;(r.waitingFacts ?? []).forEach((text, i) => lines.push(`Waiting for a yes, ${i}: ${text}  (confirm-fact --index ${i} or reject-fact --index ${i})`))'] : []),
    '  return lines',
    '}',
  )
  const code = out.join('\n')
  const turnLoops = f.loops.flatMap((l) => [`run${pascal(l)}Loop`, `resume${pascal(l)}Loop`])
  return assemble(header, code, [
    value(RT, 'SpendCapReachedError'),
    value(RT, 'UNTRUSTED_CONTENT_PROMPT'),
    type(RT, 'Features'),
    type(RT, 'FsBackend'),
    type(RT, 'MemoryAdapter'),
    type(RT, 'SettingsStore'),
    value(RT, 'formatPlanProgress'),
    value('./plans.js', 'createPlans'),
    value('./plans.js', 'PlansOffError'),
    type('./plans.js', 'Plans'),
    type('./plans.js', 'PlanRecord'),
    value('./goals.js', 'createGoals'),
    value('./goals.js', 'GoalsOffError'),
    type('./goals.js', 'Goals'),
    ...turnLoops.map((n) => value('./loops.js', n)),
    ...f.loops.map((l) => type('./loops.js', `${pascal(l)}LoopPorts`)),
    type('./loops.js', 'LoopResult'),
    type('./loops.js', 'StageCall'),
    type('./loops.js', 'ToolBody'),
    type('./tools.js', 'ToolName'),
    value('./memory.js', 'createMemory'),
    value('./folder-tools.js', 'createFolderTools'),
    value('./chat-approvals.js', 'createChatApprovals'),
    value('./chat-approvals.js', 'HELD_ACTIONS'),
    type('./chat-approvals.js', 'ChatApprovals'),
    type('./chat-approvals.js', 'ChatApprovalHooks'),
    value('./features.js', 'loadFeatureSet'),
    type('./features.js', 'FeatureSet'),
    type('./model.js', 'Model'),
    type('./settings.js', 'Config'),
    ...(f.guard ? [value('./turn.js', `create${N}Turn`)] : [value('./turn.js', `run${N}Turn`)]),
    ...(f.apps.length ? [type('./turn.js', 'AppStage')] : []),
  ]).replace(/^(?=export interface ChatResult)/m, workspace && f.decisions.length ? workspaceHelper(workspace) : '')
}

/** The folder a held write or shell command works in: the design's setting. */
function workspaceHelper(setting: string): string {
  return `/** The folder a held write or shell command works in: the design's setting \`${setting}\`. */\nconst workspaceOf = (config: Config): string => {\n  const root = config[${str(setting)}]\n  if (!root) throw new Error(${str(`No workspace is set. Run: config set ${setting} <folder>`)})\n  return root.replace(/\\/+$/, '') || '/'\n}\n\n`
}

// -- src/chat-hooks.ts -------------------------------------------------------------------------------------------------------------

/** What the design's `texts` and `ask_and_apply` write of the hooks: the bodies of the read tools, and the held call of the proposing tool. */
function writtenHooks(d: AppDesign, f: ReturnType<typeof facts>) {
  const reads = d.texts?.read_tools ?? {}
  const body = (tool: string): 'sections' | 'section' | undefined => (reads.sections === tool ? 'sections' : reads.section === tool ? 'section' : undefined)
  const held = d.ask_and_apply !== undefined && f.appStaged.includes(d.ask_and_apply.tool)
  const stubs = f.hooked.filter((t) => !body(t))
  return { body, held, stubs, heldStubs: f.appStaged.filter((t) => !(held && t === d.ask_and_apply!.tool)) }
}

/** True when nothing of `src/chat-hooks.ts` is left for a person to write: the generator then owns the file. */
export function chatHooksComplete(d: AppDesign): boolean {
  if (!d.chat_app) return false
  const f = facts(d)
  const w = writtenHooks(d, f)
  return w.stubs.length === 0 && w.heldStubs.length === 0 && f.apps.length === 0 && !f.hooks.shell && !f.hooks.email
}

export function chatHooksFile(m: Model, header: string): string {
  const d = m.d
  const f = facts(d)
  const w = writtenHooks(d, f)
  const complete = chatHooksComplete(d)
  const lines: string[] = []
  const push = (...x: string[]): void => void lines.push(...x)
  push(
    '/**',
    ...(complete
      ? [' * Written by the generator from the design (the tools with a `folder`, `texts`, `ask_and_apply`). Nothing here is left to write.', ' */']
      : [
          ' * YOURS TO WRITE. The generated chat (src/chat.ts) calls these; the generator wrote this file once and never touches it again.',
          ' * Replace each body with the real work. Until then a call fails with a message that says so.',
          ' *',
          " * A tool's body gets what the model passed and answers the text the model reads. A tool of the design that is held for a yes has no body",
          ' * here: its approval does the work.',
          ' */',
        ]),
    'export interface ChatHooksDeps {',
    '  config: Config',
    '  fs: FsBackend',
    '  settings: SettingsStore',
    ...(wiresTexts(d) ? ["  /** The texts of the design (`texts`). */", '  texts: Texts'] : []),
    ...(f.apps.length || Object.keys(d.judges ?? {}).length ? ['  /** The model behind the spending cap (made on first use): what a tool or stage of yours asks a judge with (`createJudges({ llm: (await deps.model()).llm })`). */', '  model: () => Promise<Model>'] : []),
    '}',
    '',
    ...(w.stubs.length || w.heldStubs.length || f.hooks.shell || f.hooks.email ? ['const notWritten = (what: string): never => {', '  throw new AppActionError(`${what} is not written yet. Write it in src/chat-hooks.ts.`)', '}', ''] : []),
    `export function createChatHooks(${wiresTexts(d) ? 'deps' : '_deps'}: ChatHooksDeps): ChatHooks {`,
    '  return {',
    '    tools: {',
    ...f.hooked.flatMap((t): string[] => {
      const kind = w.body(t)
      const tn = d.texts?.name ?? 'article'
      if (kind === 'sections') return [`      ${prop(t)}: async (input) => (await deps.texts.get(String(input.${tn}))).meta.sections.map((s) => s.heading).join('\\n') || '(no sections)',`]
      if (kind === 'section')
        return [
          `      ${prop(t)}: async (input) => {`,
          `        const bundle = await deps.texts.get(String(input.${tn}))`,
          '        const section = bundle.meta.sections.find((s) => s.heading === input.heading)',
          '        if (!section) throw new AppActionError(`There is no section "${String(input.heading)}".`)',
          '        return bundle.markdown.slice(section.span.start, section.span.end)',
          '      },',
        ]
      return [`      ${prop(t)}: async () => notWritten(${str(`The tool "${t}"`)}),`]
    }),
    '    },',
  )
  if (f.apps.length) push('    stages: {', ...f.apps.map((a) => `      ${prop(a)}: async () => proceedTurn(), // yours: ${a} does nothing until you write it`), '    },')
  if (w.held && w.heldStubs.length === 0) push('    held: createEditHeld({ texts: deps.texts }),')
  else if (f.appStaged.length) {
    push(
      '    held: {',
      `      stage: async () => notWritten(${str(`The approval that holds ${f.appStaged.join(', ')}`)}),`,
      `      answer: async () => notWritten(${str(`The answer to ${f.appStaged.join(', ')}`)}),`,
      '    },',
    )
  }
  if (f.hooks.shell || f.hooks.email) {
    push('    approvals: {')
    if (f.hooks.shell) push(`      ${prop(f.hooks.shell.def.hook!)}: async () => notWritten(${str('Running a shell command')}),`)
    if (f.hooks.email) push(`      ${prop(f.hooks.email.def.hook!)}: async () => notWritten(${str('Sending an email')}),`)
    push('    },')
  }
  push('  }', '}')
  return assemble(header, lines.join('\n'), [
    value(RT, 'AppActionError'),
    type(RT, 'FsBackend'),
    type(RT, 'SettingsStore'),
    type('./chat.js', 'ChatHooks'),
    type('./texts.js', 'Texts'),
    value('./ask-and-apply.js', 'createEditHeld'),
    ...(f.apps.length || Object.keys(d.judges ?? {}).length ? [type('./model.js', 'Model')] : []),
    ...(f.apps.length ? [type('./turn.js', 'AppStage'), value(RT, 'proceedTurn')] : []),
    type('./settings.js', 'Config'),
  ])
}

// -- the tests ---------------------------------------------------------------------------------------------------------------------

function auditRules(turn: DesignTurn): string[] {
  if (!turn.audit) return []
  return [
    `{ when: { system: ${str(turn.audit.audit_prompt)} }, reply: { json: { claimsUnrecordedWork: false, promisesWorkNotDone: false, unverifiedOutsideFacts: false, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false } } }`,
    `{ when: { system: ${str(turn.audit.responds_prompt)} }, reply: { json: { respondsToMessage: true } } }`,
  ]
}

/** A platform for a test: in-memory files and settings, a scripted model. */
/** `cli`: the project has a command line (`--target node` or `both`), so its tests may use it. */
export function chatTestFile(m: Model, header: string, cli = true): string {
  const d = m.d
  const f = facts(d)
  const { turn } = f
  const rootSetting = f.c.workspace_setting
  const rules = [
    ...(turn.classifier ? [`{ when: { system: ${str(turn.classifier.system)} }, reply: { json: { intent: ${str(turn.classifier.intents[0]!)}, riskLevel: 'LOW', riskReason: 'fine', requiresApproval: false${judgedAnswer(turn)} } } }`] : []),
    ...auditRules(turn),
    "{ reply: 'the reply' }",
  ]
  const code: string[] = []
  const push = (...x: string[]): void => void code.push(...x)
  push(
    'const platform = (client: ILLMClient) => ({ fs: fakeFs(), dataDir: \'/data\', settings: createMemorySettingsStore(), configFile: \'/config.json\', client })',
    '',
    `const config = (): Config => settings.resolve({ ${rootSetting ? `${prop(rootSetting)}: '/ws', ` : ''}${d.model ? `${prop(d.model.key_setting)}: 'a-test-key-value'` : ''} } as never).config`,
    '',
    "describe('the chat app', () => {",
    "  it('ask runs the turn on the message and gives the reply, with the model behind the spending cap', async () => {",
    `    const model = scriptedModel([${rules.join(', ')}])`,
    '    const app = createApp(config(), platform(model))',
    "    const job = app.session.start('ask', { message: 'hello' })",
    '    const done = await job.done',
    "    expect(done).toMatchObject({ status: 'done', result: { status: 'ok', reply: 'the reply' } })",
    '    expect(model.unmatched).toEqual([])',
    '    expect((await app.model()).meter).toBeDefined()',
    '  })',
  )
  if (f.guard?.retry && turn.audit) {
    const flagged = (flag: boolean): string => `{ claimsUnrecordedWork: ${flag}, promisesWorkNotDone: false, unverifiedOutsideFacts: false, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false }`
    push(
      '',
      "  it('a reply the audit flags is corrected once, and the correction is what the person gets', async () => {",
      `    const model = scriptedModel([${[
        ...(turn.classifier ? [rules[0]!] : []),
        `{ when: { system: ${str(turn.audit.audit_prompt)} }, replies: [{ json: ${flagged(true)} }, { json: ${flagged(true)} }, { json: ${flagged(false)} }, { json: ${flagged(false)} }] }`,
        `{ when: { system: ${str(turn.audit.responds_prompt)} }, reply: { json: { respondsToMessage: true } } }`,
        "{ replies: ['I closed it.', 'I could not close it: nothing was recorded.'] }",
      ].join(', ')}])`,
      '    const app = createApp(config(), platform(model))',
      "    const done = await app.session.start('ask', { message: 'close it' }).done",
      "    expect(done).toMatchObject({ status: 'done', result: { status: 'ok', reply: 'I could not close it: nothing was recorded.' } })",
      '    expect(model.unmatched).toEqual([])',
      '  })',
    )
  }
  if (f.paused) {
    push(
      '',
      "  it('an answer to nothing held says so, and changes nothing', async () => {",
      '    const app = createApp(config(), platform(scriptedModel([])))',
      "    expect(await app.chat.approve('nothing-here')).toMatchObject({ status: 'gone' })",
      "    expect(await app.chat.decline('nothing-here')).toMatchObject({ status: 'gone' })",
      '  })',
    )
  }
  const envPart = m.hasFeatures ? ', env: {}' : ''
  const switchOn = (id: string | undefined): string[] => {
    const feature = id ? d.features?.find((x) => x.id === id) : undefined
    return feature ? [`    await app.features.set(${str(feature.id)}, ${str(feature.kind === 'mode' ? feature.choices![feature.choices!.length - 1]! : 'on')})`] : []
  }
  if (f.plans) {
    const gate = d.plans!.feature
    push(
      '',
      "  it('plans: a plan is drafted, put up for a yes, approved, and worked through; nothing is thrown for what cannot be done', async () => {",
      `    const app = createApp(config(), { ...platform(scriptedModel([]))${envPart} })`,
      ...(gate ? ["    expect(await app.chat.planAdd('read two books', 'pick one; read it')).toMatchObject({ status: 'off' })", ...switchOn(gate)] : []),
      "    expect(await app.chat.planShow()).toMatchObject({ status: 'not_found' })",
      "    const added = await app.chat.planAdd('read two books', 'pick one; read it')",
      "    expect(added.status).toBe('ok')",
      "    const id = /plan-approve --id (\\S+)\\./.exec((added.lines ?? []).join('\\n'))?.[1]",
      '    expect(id).toBeDefined()',
      "    expect(await app.chat.planDone('s1')).toMatchObject({ status: 'refused' })",
      "    expect(await app.chat.planDecide('not-it', 'approve')).toMatchObject({ status: 'gone' })",
      "    expect(await app.chat.planDecide(id!, 'approve')).toMatchObject({ status: 'ok' })",
      "    expect(await app.chat.planDone('nope')).toMatchObject({ status: 'not_found' })",
      "    expect(await app.chat.planDone('s1')).toMatchObject({ status: 'ok' })",
      "    expect(((await app.chat.planDone('s2')).lines ?? []).join('\\n')).toContain('100.0% complete')",
      "    expect(await app.chat.planAdd('x', ''.padEnd(40, 'a;'))).toMatchObject({ status: 'refused' })",
      '  })',
      '',
      "  it('plan-decline drops the plan that is waiting', async () => {",
      `    const app = createApp(config(), { ...platform(scriptedModel([]))${envPart} })`,
      ...switchOn(gate),
      "    const added = await app.chat.planAdd('read one book')",
      "    const id = /plan-decline --id (\\S+)\\./.exec((added.lines ?? []).join('\\n'))?.[1]",
      "    expect(await app.chat.planDecide(id!, 'decline')).toMatchObject({ status: 'ok' })",
      "    expect(await app.chat.planDone('s1')).toMatchObject({ status: 'refused' })",
      '  })',
    )
  }
  if (f.goals) {
    const gate = d.goals!.feature
    push(
      '',
      "  it('goals: added, listed, given focus and dropped; off while the feature that enables them is off', async () => {",
      `    const app = createApp(config(), { ...platform(scriptedModel([]))${envPart} })`,
      ...(gate ? ["    expect(await app.chat.goalAdd('learn rust', false)).toMatchObject({ status: 'off' })", ...switchOn(gate)] : []),
      "    expect((await app.chat.goalList()).lines).toEqual(['There are no goals yet. Add one with: goal-add'])",
      "    expect(await app.chat.goalAdd('learn rust', false)).toMatchObject({ status: 'ok' })",
      "    expect(await app.chat.goalAdd('write notes', true)).toMatchObject({ status: 'ok' })",
      "    const listed = (await app.chat.goalList()).lines ?? []",
      '    expect(listed).toHaveLength(2)',
      "    const ids = listed.map((line) => /^[* ] (\\S+) \\[/.exec(line)![1]!)",
      "    expect(listed.filter((line) => line.startsWith('*'))).toHaveLength(1)",
      "    expect(await app.chat.goalFocus(ids[0]!)).toMatchObject({ status: 'ok' })",
      "    expect(await app.chat.goalFocus('nope')).toMatchObject({ status: 'refused' })",
      "    expect(await app.chat.goalAbandon(ids[1]!)).toMatchObject({ status: 'ok' })",
      '  })',
    )
  }
  if (d.commands && cli) {
    push(
      '',
      "  it('help lists the commands of the table, and every command of the table is a command of the command line', async () => {",
      '    const output = new PassThrough()',
      "    let out = ''",
      "    output.on('data', (chunk: Buffer) => (out += chunk.toString()))",
      "    expect(await runCli({ argv: ['help'], env: {}, output, platform: platform(scriptedModel([])) })).toBe(0)",
      ...(d.commands.cli_help === 'invocation' ? ["    for (const key of dispatchKeys('cli')) expect(out).toContain(key.replace(/^\\//, ''))"] : ['    for (const line of helpLines(\'cli\')) expect(out).toContain(line)']),
      "    const keys = dispatchKeys('cli').map((k) => k.replace(/^\\//, ''))",
      "    const commands = createApp(config(), platform(scriptedModel([]))).session.describe().actions.map((a) => a.name)",
      "    for (const key of keys) expect([...commands, 'help', 'config'" + (m.hasFeatures ? ", 'features'" : '') + `, ...${lit(commandHandlerKeys(d))}]).toContain(key)`,
      '  })',
    )
  }
  push('})')
  return assemble(header, code.join('\n'), [
    value('node:stream', 'PassThrough'),
    value(RT, 'createMemorySettingsStore'),
    type(RT, 'ILLMClient'),
    value(KIT, 'fakeFs'),
    value(KIT, 'scriptedModel'),
    value('vitest', 'describe'),
    value('vitest', 'expect'),
    value('vitest', 'it'),
    value('../src/app.js', 'createApp'),
    value('../src/cli.js', 'runCli'),
    value('../src/commands.js', 'dispatchKeys'),
    value('../src/commands.js', 'helpLines'),
    type('../src/settings.js', 'Config'),
    value('../src/settings.js', 'settings'),
  ])
}

/** The first words of the table's commands that name a handler of the app's own: they are not commands of the command line. */
function commandHandlerKeys(d: AppDesign): string[] {
  return (d.commands?.table ?? []).filter((r) => r.handler).map((r) => r.name.replace(/^\//, '').split(' ')[0]!)
}

/** The design's cases, run against the chat: the actions by name, a `decide` step answering the held call, the facts read back. */
/** The source lines of the chat case target (the function a case drives the chat through). */
function chatTargetLines(m: Model): string[] {
  const d = m.d
  const f = facts(d)
  const ws = f.c.workspace_setting
  const code = [
    ...(wiresTexts(d)
      ? [
          '/**',
          " * What a result says, as outcomes (a case compares them as written). A turn: the status, the reply, the risk the classifier gave and whether it",
          " * asked for approval. Any other action (a custom one): each field of its result, written as text (`{ version: 2 }` is `{ version: '2' }`).",
          ' */',
          'const outcomesOfResult = (r: Record<string, unknown>): Record<string, string> => {',
          "  if (typeof r.status !== 'string') return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]))",
          '  const t = r as unknown as ChatResult',
          '  return {',
          '    status: t.status,',
          '    ...(t.reply !== undefined ? { reply: t.reply } : {}),',
          '    ...(t.riskLevel ? { risk: t.riskLevel } : {}),',
          '    ...(t.requiresApproval !== undefined ? { approvalRequired: String(t.requiresApproval) } : {}),',
          '  }',
          '}',
          '',
        ]
      : [
          '/** What a result says, as outcomes (a case compares them as written): the status, the reply, the risk the classifier gave and whether it asked for approval. */',
          'const outcomesOfResult = (r: ChatResult): Record<string, string> => ({',
          '  status: r.status,',
          '  ...(r.reply !== undefined ? { reply: r.reply } : {}),',
          '  ...(r.riskLevel ? { risk: r.riskLevel } : {}),',
          '  ...(r.requiresApproval !== undefined ? { approvalRequired: String(r.requiresApproval) } : {}),',
          '})',
          '',
        ]),
    ...(f.decisions.length
      ? [
          '/** Held calls and undo entries are the app\'s own bookkeeping, kept inside the workspace: a case observes the notes, so they are kept elsewhere. */',
          'function apart(fs: FsBackend, root: string): FsBackend {',
          `  const hidden = [${['PENDING_DIR', ...(f.decisions.some((x) => x.def.operation !== 'email') ? ['UNDO_DIR'] : [])].map((n) => `\`\${root}/\${${n}}\``).join(', ')}]`,
          '  const away = (p: string): string => (hidden.some((h) => p === h || p.startsWith(`${h}/`)) ? `/bookkeeping${p.slice(root.length)}` : p)',
          '  return {',
          '    readTextFile: (p) => fs.readTextFile(away(p)),',
          '    writeTextFile: (p, c) => fs.writeTextFile(away(p), c),',
          '    removeFile: (p) => fs.removeFile(away(p)),',
          '    mkdir: (p) => fs.mkdir(away(p)),',
          '    readDir: (p) => fs.readDir(away(p)),',
          '    ...(fs.realpath ? { realpath: (p: string) => fs.realpath!(away(p)) } : {}),',
          '    ...(fs.stat ? { stat: (p: string) => fs.stat!(away(p)) } : {}),',
          '    ...(fs.rename ? { rename: (from: string, to: string) => fs.rename!(away(from), away(to)) } : {}),',
          '  }',
          '}',
          '',
        ]
      : []),
    '/**',
    " * The chat as a case drives it. The case's `config` sets settings by key; its `features` (`{ id: value }`) are the user's choices and its",
    " * `env` (`{ ENV_VAR: value }`) the operator's environment. A `decide` step answers the held call with `approve` or `decline`, and the first waiting fact with `confirm` or `reject`.",
    ' */',
    'async function target(env: CaseEnv): Promise<CaseTarget> {',
    '  const { features, env: pins, ...own } = (env.config ?? {}) as { features?: Record<string, string | boolean | number>; env?: Record<string, string> } & Record<string, unknown>',
    `  const { config } = settings.resolve({ ${ws ? `${prop(ws)}: env.root, ` : ''}${d.model ? `${prop(d.model.key_setting)}: 'a-test-key-value', ` : ''}...own } as never)`,
    ...(wiresTexts(d) ? ['  // ids of new texts: the ids the case seeds first, then a sequence (never random, so a case can name a text)', '  const ids: string[] = []', '  let made = 0', `  const newId = (): string => ids.shift() ?? ${str(d.texts!.id_prefix)} + ++made`] : []),
    `  const app = createApp(config, { fs: ${f.decisions.length ? 'apart(env.fs, env.root)' : 'env.fs'}, dataDir: '/data', settings: createMemorySettingsStore(), client: env.model${m.hasFeatures ? ', env: pins' : ''}${wiresTexts(d) ? ', newId' : ''} })`,
    ...(m.hasFeatures ? ['  for (const [id, value] of Object.entries(features ?? {})) await app.features.set(id, value)'] : []),
    ...(wiresTexts(d)
      ? [
          '  for (const seeded of env.seed?.texts ?? []) {',
          '    ids.push(seeded.id)',
          '    const id = await app.texts.create(seeded.title, seeded.markdown)',
          ...(d.claims ? ['    for (const claim of seeded.claims ?? []) await app.claims.add(id, claim.text, claim.passage)'] : []),
          ...(d.texts?.seed_versions ? ["    for (let n = 0; n < (seeded.versions ?? 0); n++) await app.texts.saveVersion(id, 'Seeded')"] : []),
          '  }',
        ]
      : []),
    "  let pending = ''",
    '  const run = async (action: string, input: unknown): Promise<Record<string, string>> => {',
    '    const outcome = await app.session.start(action, input).done',
    "    if (outcome.status !== 'done') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)",
    `    const result = outcome.result as ${wiresTexts(d) ? 'Record<string, unknown>' : 'ChatResult'}`,
    ...(wiresTexts(d) ? ["    pending = typeof result.pendingActionId === 'string' ? result.pendingActionId : pending"] : ['    pending = result.pendingActionId ?? pending']),
    '    return outcomesOfResult(result)',
    '  }',
    '  return {',
    '    run,',
    ...(wiresTexts(d)
      ? [
          '    async texts() {',
          '      const out: Record<string, string> = {}',
          '      for (const ref of await app.texts.list()) {',
          '        const bundle = await app.texts.get(ref.id)',
          '        out[ref.id] = bundle.markdown',
          '        out[`${ref.id}#versions`] = String(bundle.snapshots.length)',
          "        out[`${ref.id}#suggestions`] = bundle.meta.suggestions.map((s) => s.state).join(',')",
          "        out[`${ref.id}#comments`] = bundle.meta.comments.map((c) => c.state).join(',')",
          ...(d.claims ? [`        out[\`\${ref.id}#claims\`] = String(((bundle.meta as unknown as Record<string, unknown>)[${str(d.claims.list)}] as unknown[] | undefined)?.length ?? 0)`] : []),
          '      }',
          '      return out',
          '    },',
        ]
      : []),
    ...(f.paused || f.memory
      ? [
          '    decide: (choice) => {',
          ...(f.paused ? ["      if (choice === 'approve' || choice === 'decline') return run(choice, { id: pending })"] : []),
          ...(f.memory ? ["      if (choice === 'confirm' || choice === 'reject') return run(`${choice}-fact`, { index: 0 })"] : []),
          '      throw new Error(`nothing to ${choice}`)',
          '    },',
        ]
      : []),
    ...(f.memory
      ? [
          '    async records() {',
          '      const memory = await app.chat.memory()',
          '      return { ...Object.fromEntries((await memory.facts()).map((x) => [x.text, \'durable\'])), ...Object.fromEntries((await memory.pending()).map((x) => [x.text, \'pending\'])) }',
          '    },',
        ]
      : []),
    '  }',
    '}',
  ]
  return code
}

/** src/case-target.ts of a chat design: the chat as a case drives it, used by test/cases.test.ts and, in a page, by src/browser-cases.ts. */
export function chatCaseTargetFile(m: Model, header: string): string {
  const code = chatTargetLines(m).join('\n').replace('async function target(', 'export async function createCaseTarget(')
  return assemble(header, code, [
    value(RT, 'createMemorySettingsStore'),
    type(KIT, 'CaseEnv'),
    type(KIT, 'CaseTarget'),
    type(RT, 'FsBackend'),
    value('./app.js', 'createApp'),
    value('./chat-approvals.js', 'PENDING_DIR'),
    value('./chat-approvals.js', 'UNDO_DIR'),
    type('./chat.js', 'ChatResult'),
    value('./settings.js', 'settings'),
  ])
}

// -- src/chat-assembly.ts ----------------------------------------------------------------------------------------------------------

/** The chat's deps built from the configuration and what only the surface supplies, over the shared `defineAssembly`. */
export function chatAssemblyFile(m: Model, header: string): string {
  const hasFeatures = m.hasFeatures
  const gates = m.d.chat_app?.gates ?? []
  const switches = gates.map((g) => str(g.switch)).join(' | ')
  const out: string[] = [
    ...(gates.length ? ['/** The switches a surface can turn on when it builds the chat (the design\'s `chat_app.gates`). */', `export type ChatSwitch = ${switches}`, ''] : []),
    '/**',
    " * What only the surface supplies to the chat: where it keeps files and small values, the model (made on first use), the bodies of the tools",
    hasFeatures ? " * and the design's features." : ' * and, for a design with no features, nothing to switch.',
    ' */',
    'export interface ChatPlatform {',
    '  fs: FsBackend',
    '  settings: SettingsStore',
    '  model: () => Promise<Model>',
    '  hooks: ChatHooks',
    hasFeatures ? '  features: Features' : '  /** Nothing a surface can switch in this design. */\n  features: Record<never, boolean>',
    ...(gates.length ? ['  /** What this surface restricts: a switch left out is off. */', '  switches: Record<ChatSwitch, boolean>'] : []),
    '}',
    '',
    '/**',
    " * The chat's deps from the configuration and the platform: the base every surface passes, with a key left out rather than passed as undefined.",
    ' * The assembly itself is the shared `defineAssembly`; this is the design\'s table.',
    ' */',
    ...(gates.length
      ? [
          '/** The platform with its switches as the flags the gates read. */',
          'interface Surface {',
          '  platform: ChatPlatform',
          '  features: Record<ChatSwitch, boolean>',
          '}',
          '',
          'const assemble = defineAssembly<Config, Surface, ChatDeps, ChatSwitch>({',
          `  base: (config, { platform }) => ({ config, fs: platform.fs, settings: platform.settings, ${hasFeatures ? 'features: platform.features, ' : ''}model: platform.model, hooks: platform.hooks }),`,
          '  gates: [',
          ...gates.flatMap((g, i) => {
            const earlier = gates.slice(0, i)
            const list = [...earlier.map((e) => `...(features[${str(e.switch)}] ? [${e.withhold.map(str).join(', ')}] : [])`), ...g.withhold.map(str)]
            return [`    { feature: ${str(g.switch)}, apply: (_config, ${earlier.length ? '{ features }' : '_surface'}) => ({ withhold: [${list.join(', ')}] as NonNullable<ChatDeps['withhold']> }) },`]
          }),
          '  ],',
          '})',
          '',
          'export const buildOptions: (config: Config, platform: ChatPlatform) => ChatDeps = (config, platform) => assemble(config, { platform, features: platform.switches })',
          '',
        ]
      : [
          'export const buildOptions: (config: Config, platform: ChatPlatform) => ChatDeps = defineAssembly<Config, ChatPlatform, ChatDeps, never>({',
          `  base: (config, platform) => ({ config, fs: platform.fs, settings: platform.settings, ${hasFeatures ? 'features: platform.features, ' : ''}model: platform.model, hooks: platform.hooks }),`,
          '})',
          '',
        ]),
    '/** The platform of the chat from what the app already has (its files and settings) and the parts only the app builds. */',
    `export function chatPlatform(app: Pick<Platform, 'fs' | 'settings'>, parts: { model: ChatPlatform['model']; hooks: ChatHooks${hasFeatures ? '; features: Features' : ''}${gates.length ? '; switches?: Partial<Record<ChatSwitch, boolean>>' : ''} }): ChatPlatform {`,
    `  return { fs: app.fs, settings: app.settings, model: parts.model, hooks: parts.hooks, features: ${hasFeatures ? 'parts.features' : '{}'}${gates.length ? `, switches: { ${gates.map((g) => `${prop(g.switch)}: parts.switches?.[${str(g.switch)}] === true`).join(', ')} }` : ''} }`,
    '}',
  ]
  return assemble(header, out.join('\n'), [
    value(RT, 'defineAssembly'),
    type(RT, 'Features'),
    type(RT, 'FsBackend'),
    type(RT, 'SettingsStore'),
    type('./chat.js', 'ChatDeps'),
    type('./chat.js', 'ChatHooks'),
    type('./model.js', 'Model'),
    type('./ports.js', 'Platform'),
    type('./settings.js', 'Config'),
  ])
}

export function chatAssemblyTestFile(m: Model, header: string): string {
  const hasFeatures = m.hasFeatures
  const gates = m.d.chat_app?.gates ?? []
  const code = [
    "describe('the chat assembly', () => {",
    "  it('the deps are the configuration and what the surface supplies, with no key left undefined', () => {",
    '    const config = {} as Config',
    '    const fs = {} as FsBackend',
    '    const settings = createMemorySettingsStore()',
    '    const model = async (): Promise<Model> => ({}) as Model',
    '    const hooks = {} as ChatHooks',
    ...(hasFeatures ? ['    const features = {} as Features'] : []),
    `    const deps = buildOptions(config, chatPlatform({ fs, settings }, { model, hooks${hasFeatures ? ', features' : ''} }))`,
    '    expect(deps.config).toBe(config)',
    '    expect(deps.fs).toBe(fs)',
    '    expect(deps.settings).toBe(settings)',
    '    expect(deps.model).toBe(model)',
    '    expect(deps.hooks).toBe(hooks)',
    ...(hasFeatures ? ['    expect(deps.features).toBe(features)'] : []),
    `    expect(Object.keys(deps).sort()).toEqual(${JSON.stringify(['config', ...(hasFeatures ? ['features'] : []), 'fs', 'hooks', 'model', 'settings']).replace(/"/g, "'").replace(/,/g, ', ')})`,
    '  })',
    ...(gates.flatMap((g) => [
      '',
      `  it('the switch ${g.switch} withholds ${g.withhold.join(', ')} when a surface turns it on, and adds nothing when it is left off', () => {`,
      '    const make = (switches?: Parameters<typeof chatPlatform>[1][\'switches\']) =>',
      `      buildOptions({} as Config, chatPlatform({ fs: {} as FsBackend, settings: createMemorySettingsStore() }, { model: async (): Promise<Model> => ({}) as Model, hooks: {} as ChatHooks${hasFeatures ? ', features: {} as Features' : ''}, ...(switches ? { switches } : {}) }))`,
      "    expect('withhold' in make()).toBe(false)",
      `    expect(make({ ${prop(g.switch)}: true }).withhold).toEqual([${g.withhold.map(str).join(', ')}])`,
      '  })',
    ])),
    '})',
  ]
  return assemble(header, code.join('\n'), [
    value(RT, 'createMemorySettingsStore'),
    type(RT, 'Features'),
    type(RT, 'FsBackend'),
    value('vitest', 'describe'),
    value('vitest', 'expect'),
    value('vitest', 'it'),
    value('../src/chat-assembly.js', 'buildOptions'),
    value('../src/chat-assembly.js', 'chatPlatform'),
    type('../src/chat.js', 'ChatHooks'),
    type('../src/model.js', 'Model'),
    type('../src/settings.js', 'Config'),
  ])
}

/** The files of a chat design's entry point; none for a design without. */
export function chatFiles(m: Model, header: string, cases: boolean, cli = true): AppFile[] {
  if (!m.d.chat_app) return []
  return [
    { path: 'src/chat.ts', content: chatFile(m, header) },
    ...(folderToolNames(m.d).length ? [{ path: 'src/folder-tools.ts', content: folderToolsFile(m.d, header) }] : []),
    { path: 'src/chat-assembly.ts', content: chatAssemblyFile(m, header) },
    { path: 'src/chat-hooks.ts', content: chatHooksFile(m, header), ...(chatHooksComplete(m.d) ? {} : { yours: true as const }) },
    { path: 'test/chat-assembly.test.ts', content: chatAssemblyTestFile(m, header) },
    { path: 'test/chat.test.ts', content: chatTestFile(m, header, cli) },
    ...(cases ? [{ path: 'src/case-target.ts', content: chatCaseTargetFile(m, header) }, { path: 'test/cases.test.ts', content: casesTestFile(header) }] : []),
  ]
}

