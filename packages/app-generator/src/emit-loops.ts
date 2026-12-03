// What a design's `loops` become: src/loops.ts (the tool definitions the model is offered, one function per loop that runs it, and one that
// carries on after an approval) and test/loops.test.ts (the loop run against a scripted model with in-memory stores). Written with the
// shared parts `parts.tool_loop` and `parts.tool_control_plane`; the model, the tool bodies, the place a pause is kept and the staging of a
// call are ports the app gives. Nothing is written for a design that has no `loops`.
import type { AppDesign, DesignLoop, DesignTool } from '@buildaharness/flow-spec/design'
import { RT, KIT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, oneLine, pascal, prop, str, upperSnake, camel } from './text.js'

/** The JSON schema of what the model passes to a tool: the design's `input`, or no arguments. */
function inputSchema(tool: DesignTool): unknown {
  const input = tool.input
  if (!input) return { type: 'object', properties: {} }
  return { type: 'object', properties: input.properties, ...(input.required?.length ? { required: input.required } : {}), ...(tool.strict_input === false ? {} : { additionalProperties: false }) }
}

const CORE = `/** Runs one tool of a loop; the app's own code. The text it returns is what the model reads (wrapped first when the tool's answer is outside content). */
export type ToolBody = (input: Record<string, unknown>) => Promise<string>

/** Holds a call for a person's yes. Returns the id the answer will come back under, and why the call was held. It may throw to refuse the call: the model then sees the message. */
export type StageCall = (call: ToolCallResult, decision: string) => Promise<{ pendingActionId: string; reason: string }>

/** A page or file the loop read, kept so the answer can be checked against it later. */
export interface LoopSource {
  tool: string
  input: Record<string, unknown>
  excerpt: string
}

/** What a paused run keeps so that an approval can carry it on. */
export interface LoopResume {
  loop: string
  messages: ChatMessage[]
  /** Every call of the model's last reply: each needs a result before the model is asked again. */
  calls: ToolCallResult[]
  sources: LoopSource[]
}

export type LoopPaused = PausedResult & { resume?: LoopResume }
export type LoopResult = GenericToolLoopResult<LoopSource, LoopPaused>

export interface LoopPorts {
  llm: ILLMClient
  onUsage?: (usage: TokenUsage) => void
  onToken?: (token: string) => void
  /** How risky the message is, when something has judged it. \`UNKNOWN\` asks a person; the other levels change nothing. */
  risk?: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN'
  /** Text added after the loop's instructions for this run (what is known about the person, the state of memory): the model reads one system message. */
  systemExtra?: string
}

interface LoopDef {
  name: string
  system: string
  tools: readonly ToolName[]
  maxSteps: number
  /** true, false, or the switch that turns the live control state on. */
  controlState: boolean | string
  onOutOfSteps: 'summarize' | 'escalate'
  pause: boolean
}

type DriveExtras = { bodies: Partial<Record<ToolName, ToolBody>>; stage?: StageCall; pause?: SettingsStore; features?: { featureOn(id: never): boolean } }

const pauseKey = (loop: string, id: string): string => \`loop-pending:\${loop}:\${id}\`

const offeredTools = (def: LoopDef, features: DriveExtras['features']): ToolDefinition[] =>
  def.tools.filter((t) => TOOL_ENABLED_BY[t] === undefined || features?.featureOn(TOOL_ENABLED_BY[t] as never) === true).map((t) => TOOL_DEFINITIONS[t])

async function drive(def: LoopDef, messages: ChatMessage[], sources: LoopSource[], ports: LoopPorts, extras: DriveExtras, dispatched: boolean): Promise<LoopResult> {
  const controlOn = typeof def.controlState === 'string' ? extras.features?.featureOn(def.controlState as never) === true : def.controlState
  const control = createTurnControlPlaneState([...def.tools], { pinNormal: !controlOn })
  let origin: 'user' | 'untrusted' = 'user'
  const userMessage = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
  const options = { ...(ports.onUsage ? { onUsage: ports.onUsage } : {}) }
  const tools = offeredTools(def, extras.features)
  const step = (alreadyDispatched: boolean) =>
    stepToolLoop<LoopSource, LoopPaused>(messages, alreadyDispatched, {
      llm: ports.llm,
      tools,
      callOptions: options,
      streamOptions: options,
      userMessage,
      sources,
      ...(ports.onToken ? { onToken: ports.onToken } : {}),
      isDeclared: (name) => (def.tools as readonly string[]).includes(name),
      gate: (call) => {
        const verdict = evaluateToolGate({ tool: call.name, manifest: TOOL_MANIFEST, ...(ports.risk ? { risk: ports.risk } : {}), controlState: control.controlState, origin })
        return { decision: verdict.decision, reason: verdict.reason }
      },
      execute: async (call) => {
        const body = extras.bodies[call.name as ToolName]
        if (!body) throw new Error(\`the app has no body for the tool "\${call.name}"\`)
        const text = await body(call.input)
        return (UNTRUSTED_OUTPUT_TOOLS as readonly string[]).includes(call.name) ? wrapUntrusted(text) : text
      },
      ...(extras.stage ? { stage: (response, held) => stageHeld(def, response, held, sources, extras.stage!) } : {}),
      hooks: {
        step: () => undefined,
        denied: () => undefined,
        succeeded: (call, text) => {
          if ((UNTRUSTED_OUTPUT_TOOLS as readonly string[]).includes(call.name)) origin = 'untrusted'
          sources.push({ tool: call.name, input: call.input, excerpt: text.slice(0, 2000) })
        },
        failed: () => undefined,
        refused: () => undefined,
        stagingRejected: () => undefined,
        outcome: (o) => void recordToolOutcome(control, { toolName: o.call.name, ok: o.ok, ...(o.negative !== undefined ? { negative: o.negative } : {}), callKey: \`\${o.call.name}:\${JSON.stringify(o.call.input)}\`, summary: o.text.slice(0, 200) }),
        note: () => undefined,
      },
    })
  const ran = await runToolIterations<LoopSource, LoopPaused>({
    messages,
    maxIterations: def.maxSteps,
    step,
    sources,
    initialDispatched: dispatched,
    ...(ports.onToken ? { onToken: ports.onToken } : {}),
    llm: ports.llm,
    summaryOptions: options,
    summarizeWhenOutOfSteps: def.onOutOfSteps === 'summarize',
  })
  if (!def.pause || !extras.pause) return ran.result
  const store = extras.pause
  return (await persistPausedLoop<LoopResult, LoopPaused>(ran.result, { store: { set: (key, v) => store.setSetting(key, v) }, key: (id) => pauseKey(def.name, id), state: (resume) => resume })) as LoopResult
}

/** (Exported only so a loop without a staged tool does not leave them unused.) A call to a tool that waits for approval is held, not run: the run pauses with what it needs to carry on. */
export async function stageHeld(def: LoopDef, response: { content: string; toolCalls: ToolCallResult[] }, messages: ChatMessage[], sources: LoopSource[], stage: StageCall): Promise<StageOutcome<LoopPaused> | undefined> {
  const call = response.toolCalls.find((c) => TOOL_STAGES[c.name as ToolName] !== undefined && (def.tools as readonly string[]).includes(c.name))
  if (!call) return undefined
  let held: { pendingActionId: string; reason: string }
  try {
    held = await stage(call, TOOL_STAGES[call.name as ToolName]!)
  } catch (error) {
    return { kind: 'rejected', call, error }
  }
  const resume: LoopResume = { loop: def.name, messages: [...messages, { role: 'assistant', content: response.content, toolCalls: response.toolCalls }], calls: response.toolCalls, sources: [...sources] }
  return { kind: 'paused', result: { kind: 'needs_approval', pendingActionId: held.pendingActionId, reason: held.reason, resume } }
}

/** Carries a paused run on once the held call was answered: \`outcome\` is the text the model reads as that call's result. */
export async function carryOn(def: LoopDef, pendingActionId: string, outcome: string, ports: LoopPorts, extras: DriveExtras): Promise<LoopResult> {
  const store = extras.pause
  if (!store) throw new Error(\`the loop "\${def.name}" has nowhere its paused runs are kept\`)
  const kept = (await store.getSetting(pauseKey(def.name, pendingActionId))) as LoopResume | undefined
  if (!kept) throw new Error(\`no paused run of the loop "\${def.name}" is waiting under "\${pendingActionId}"\`)
  await store.setSetting(pauseKey(def.name, pendingActionId), undefined)
  const held = kept.calls.find((c) => TOOL_STAGES[c.name as ToolName] !== undefined)
  const messages: ChatMessage[] = [...kept.messages]
  for (const call of kept.calls) {
    messages.push({ role: 'tool', toolCallId: call.id, content: call === held ? outcome : 'Not executed: another call in the same reply was held for approval. Call this tool again if it is still needed.' })
  }
  return drive(def, messages, [...kept.sources], ports, extras, true)
}`

/**
 * CORE, with the one change a design needs when a tool of a loop waits for a feature (`enabled_by`): a tool that is not offered is not a tool
 * the loop has. A call to it is refused (the model is told it is unknown) and never staged for approval; a design without such a tool gets CORE as it is.
 */
function coreFor(d: Pick<AppDesign, 'loops' | 'tools'>): string {
  const tools = d.tools ?? {}
  if (!Object.values(d.loops ?? {}).some((l) => l.tools.some((t) => tools[t]?.enabled_by))) return CORE
  let core = CORE
  const swap = (from: string, to: string): void => {
    if (!core.includes(from)) throw new Error(`loops core changed: ${from.slice(0, 60)}`)
    core = core.replace(from, to)
  }
  swap("isDeclared: (name) => (def.tools as readonly string[]).includes(name),", 'isDeclared: (name) => tools.some((t) => t.name === name),')
  swap('stageHeld(def, response, held, sources, extras.stage!)', 'stageHeld(def, response, held, sources, extras.stage!, tools)')
  swap('messages: ChatMessage[], sources: LoopSource[], stage: StageCall): Promise<StageOutcome<LoopPaused> | undefined> {', 'messages: ChatMessage[], sources: LoopSource[], stage: StageCall, offered: readonly ToolDefinition[] = def.tools.map((t) => TOOL_DEFINITIONS[t])): Promise<StageOutcome<LoopPaused> | undefined> {')
  swap("TOOL_STAGES[c.name as ToolName] !== undefined && (def.tools as readonly string[]).includes(c.name))", 'TOOL_STAGES[c.name as ToolName] !== undefined && offered.some((t) => t.name === c.name))')
  return core
}

const loopName = (n: string): string => pascal(n)

function loopCode(code: Lines, name: string, loop: DesignLoop, tools: Record<string, DesignTool>): void {
  const N = loopName(name)
  const staged = loop.tools.some((t) => tools[t]?.stage)
  const control = loop.gate?.control_state ?? true
  code.push(`/** The loop \`${name}\`: ${oneLine(loop.description ?? 'the tools it may call, its step limit and its gate, as the design says them')}. */`)
  code.block(`export const ${upperSnake(name)}_LOOP: LoopDef = {`, () => {
    code.push(`name: ${str(name)},`, `system: ${str(loop.system)},`, `tools: [${loop.tools.map(str).join(', ')}],`, `maxSteps: ${loop.max_steps},`, `controlState: ${typeof control === 'string' ? str(control) : String(control)},`, `onOutOfSteps: ${str(loop.guards?.on_out_of_steps ?? 'summarize')},`, `pause: ${loop.pause ? 'true' : 'false'},`)
  })
  code.blank()
  code.push(`export type ${N}LoopTool = ${loop.tools.map(str).join(' | ')}`, '')
  code.block(`export interface ${N}LoopPorts extends LoopPorts {`, () => {
    code.push('/** The bodies of this loop\'s tools. */', `tools: Record<${N}LoopTool, ToolBody>`)
    if (staged) code.push('/** Holds a call to a tool that waits for approval (the app\'s approvals). */', 'stage: StageCall')
    if (loop.pause) code.push(`/** Where a paused run is kept (the \`${loop.pause.records}\` store of the design). */`, 'pause: SettingsStore')
    code.push('/** The design\'s features, for a tool or a gate that depends on one. */', 'features?: FeatureSetLike')
  })
  code.blank()
  const extras = (): string => `{ bodies: ports.tools, ${staged ? 'stage: ports.stage, ' : ''}${loop.pause ? 'pause: ports.pause, ' : ''}features: ports.features }`
  code.push(`/** Runs the loop \`${name}\` on the conversation so far: ends with an answer, a pause for approval or an escalation. */`)
  code.block(`export function run${N}Loop(messages: ChatMessage[], ports: ${N}LoopPorts): Promise<LoopResult> {`, () => {
    code.push(`return drive(${upperSnake(name)}_LOOP, [{ role: 'system', content: ${upperSnake(name)}_LOOP.system + (ports.systemExtra ?? '') }, ...messages], [], ports, ${extras()}, false)`)
  })
  if (loop.pause) {
    code.blank()
    code.push(`/** Carries on a paused run of \`${name}\` after the held call was answered; \`outcome\` is what the model reads as that call's result. */`)
    code.block(`export function resume${N}Loop(pendingActionId: string, outcome: string, ports: ${N}LoopPorts): Promise<LoopResult> {`, () => {
      code.push(`return carryOn(${upperSnake(name)}_LOOP, pendingActionId, outcome, ports, ${extras()})`)
    })
  }
  code.blank()
}

export function loopsFile(d: Pick<AppDesign, 'loops' | 'tools' | 'features'>, header: string): string {
  const tools = d.tools ?? {}
  const code = new Lines()
  code.push('/** What the model is told about each tool: its name, what it does and what it takes. */')
  code.block('export const TOOL_DEFINITIONS: Record<ToolName, ToolDefinition> = {', () => {
    for (const [name, t] of Object.entries(tools)) code.push(`${prop(name)}: { name: ${str(name)}, description: ${str(t.description ?? name)}, input_schema: ${lit(inputSchema(t))} },`)
  })
  code.blank()
  code.push('/** Only what a loop reads of the features: a switch by id. */', 'interface FeatureSetLike {', `  featureOn(id: ${d.features?.some((f) => f.kind === 'switch') ? 'SwitchId' : 'never'}): boolean`, '}', '')
  code.push(coreFor(d), '')
  for (const [name, loop] of Object.entries(d.loops ?? {})) loopCode(code, name, loop, tools)
  const text = code.toString()
  return assemble(header, text, [
    value(RT, 'createTurnControlPlaneState'),
    value(RT, 'evaluateToolGate'),
    value(RT, 'persistPausedLoop'),
    value(RT, 'recordToolOutcome'),
    value(RT, 'runToolIterations'),
    value(RT, 'stepToolLoop'),
    value(RT, 'wrapUntrusted'),
    type(RT, 'ChatMessage'),
    type(RT, 'GenericToolLoopResult'),
    type(RT, 'ILLMClient'),
    type(RT, 'PausedResult'),
    type(RT, 'SettingsStore'),
    type(RT, 'StageOutcome'),
    type(RT, 'TokenUsage'),
    type(RT, 'ToolCallResult'),
    type(RT, 'ToolDefinition'),
    value('./tools.js', 'TOOL_ENABLED_BY'),
    value('./tools.js', 'TOOL_MANIFEST'),
    value('./tools.js', 'TOOL_STAGES'),
    value('./tools.js', 'UNTRUSTED_OUTPUT_TOOLS'),
    type('./tools.js', 'ToolName'),
    type('./features.js', 'SwitchId'),
  ])
}

// -- the generated tests ---------------------------------------------------------------------------------------------

export function loopsTestFile(d: Pick<AppDesign, 'loops' | 'tools' | 'features'>, header: string): string {
  const tools = d.tools ?? {}
  const code = new Lines()
  const body = (): string => "async () => 'ok'"
  code.push("const noop = () => undefined", '')
  for (const [name, loop] of Object.entries(d.loops ?? {})) {
    const N = loopName(name)
    const plain = loop.tools.find((t) => !tools[t]?.stage && (tools[t]?.effect === 'read' || tools[t]?.effect === 'local') && !tools[t]?.enabled_by)
    const staged = loop.tools.find((t) => tools[t]?.stage)
    const gatedStaged = staged !== undefined && tools[staged]?.enabled_by !== undefined
    const untrusted = loop.tools.find((t) => tools[t]?.output === 'untrusted' && !tools[t]?.stage && !tools[t]?.enabled_by)
    const ports = (extra = ''): string => `{ llm: model, tools: { ${loop.tools.map((t) => `${prop(t)}: ${t === plain ? 'seen(' + str(t) + ')' : body()}`).join(', ')} }, ${staged ? 'stage: staging(), ' : ''}${loop.pause ? 'pause: createMemorySettingsStore(), ' : ''}${extra}}`
    code.block(`describe(${str(`the loop ${name}`)}, () => {`, () => {
      code.push('const calls: string[] = []', 'const seen = (tool: string) => async () => { calls.push(tool); return \'result of \' + tool }')
      if (staged) code.push('const staging = () => async (call: { name: string }, decision: string) => ({ pendingActionId: `held-${call.name}`, reason: `held by ${decision}` })')
      code.push('void noop')
      code.blank()
      if (plain) {
        code.block(`it(${str('answers after a tool call, and only tools of the loop were offered')}, async () => {`, () => {
          code.push(
            'calls.length = 0',
            `const model = scriptedModel([{ when: { tool: ${str(plain)}, afterTool: false }, reply: { toolCalls: [{ id: 't1', name: ${str(plain)}, input: {} }] } }, { when: { afterTool: true }, reply: 'all done' }])`,
            `const result = await run${N}Loop([{ role: 'user', content: 'go' }], ${ports()})`,
            "expect(result).toMatchObject({ kind: 'final', content: 'all done' })",
            `expect(calls).toEqual([${str(plain)}])`,
            `expect(model.calls[0]!.tools!.map((t) => t.name).sort()).toEqual(${lit([...loop.tools].filter((t) => !tools[t]?.enabled_by).sort())})`,
            'expect(model.unmatched).toEqual([])',
          )
        }, '})')
        code.blank()
        code.block(`it(${str('stops at the step limit with a summary of what was done')}, async () => {`, () => {
          code.push(
            'calls.length = 0',
            `const model = scriptedModel([{ when: { tool: ${str(plain)} }, reply: { toolCalls: [{ id: 'again', name: ${str(plain)}, input: {} }] } }, { reply: 'summary of the work' }])`,
            `const result = await run${N}Loop([{ role: 'user', content: 'go' }], ${ports()})`,
            `expect(calls).toHaveLength(${upperSnake(name)}_LOOP.maxSteps)`,
            loop.guards?.on_out_of_steps === 'escalate' ? "expect(result.kind).toBe('escalated')" : "expect(result).toMatchObject({ kind: 'final', content: 'summary of the work' })",
          )
        }, '})')
        code.blank()
        code.block(`it(${str('a tool that is not of the loop is not run, and the model is told')}, async () => {`, () => {
          code.push(
            'calls.length = 0',
            `const model = scriptedModel([{ when: { tool: ${str(plain)}, afterTool: false }, reply: { toolCalls: [{ id: 'x', name: 'made_up_tool', input: {} }] } }, { when: { afterTool: true }, reply: 'fine' }])`,
            `const result = await run${N}Loop([{ role: 'user', content: 'go' }], ${ports()})`,
            "expect(result).toMatchObject({ kind: 'final', content: 'fine' })",
            'expect(calls).toEqual([])',
            "expect(model.calls[1]!.messages.find((m) => m.role === 'tool')!.content).toMatch(/Unknown tool/)",
          )
        }, '})')
        code.blank()
      }
      if (untrusted) {
        code.block(`it(${str(`the answer of ${untrusted} is outside content: wrapped, and it marks the run untrusted`)}, async () => {`, () => {
          code.push(
            `const model = scriptedModel([{ when: { tool: ${str(untrusted)}, afterTool: false }, reply: { toolCalls: [{ id: 'u', name: ${str(untrusted)}, input: {} }] } }, { when: { afterTool: true }, reply: 'read it' }])`,
            `const ports = ${ports()}`,
            `ports.tools[${str(untrusted)}] = async () => 'page text'`,
            `await run${N}Loop([{ role: 'user', content: 'go' }], ports)`,
            "expect(model.calls[1]!.messages.find((m) => m.role === 'tool')!.content).toBe(wrapUntrusted('page text'))",
          )
        }, '})')
        code.blank()
      }
      if (staged && loop.pause) {
        code.block(`it(${str(`a call of ${staged} is held for approval and the run carries on after the answer`)}, async () => {`, () => {
          code.push(
            'const pause = createMemorySettingsStore()',
            `const model = scriptedModel([{ when: { afterTool: false }, reply: { toolCalls: [{ id: 's1', name: ${str(staged)}, input: {} }] } }, { when: { afterTool: true }, reply: 'it was applied' }])`,
            `const ports = { ...${ports(gatedStaged ? 'features: { featureOn: () => true }, ' : '')}, pause }`,
            `const paused = await run${N}Loop([{ role: 'user', content: 'do it' }], ports)`,
            `expect(paused).toMatchObject({ kind: 'needs_approval', pendingActionId: ${str(`held-${staged}`)} })`,
            "expect(paused).not.toHaveProperty('resume')",
            `expect(await pause.getSetting('loop-pending:${name}:held-${staged}')).toBeDefined()`,
            `const done = await resume${N}Loop(${str(`held-${staged}`)}, 'applied', ports)`,
            "expect(done).toMatchObject({ kind: 'final', content: 'it was applied' })",
            "expect(model.calls[1]!.messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual(['applied'])",
            `expect(await pause.getSetting('loop-pending:${name}:held-${staged}')).toBeUndefined()`,
            `await expect(resume${N}Loop(${str(`held-${staged}`)}, 'again', ports)).rejects.toThrow(/no paused run/)`,
          )
        }, '})')
      }
      const gated = loop.tools.find((t) => tools[t]?.enabled_by)
      if (gated) {
        code.blank()
        code.block(`it(${str(`a call of ${gated} while its feature is off is refused, never run or held for approval`)}, async () => {`, () => {
          code.push(
            'calls.length = 0',
            `const model = scriptedModel([{ when: { afterTool: false }, reply: { toolCalls: [{ id: 'g1', name: ${str(gated)}, input: {} }] } }, { when: { afterTool: true }, reply: 'fine' }])`,
            `const result = await run${N}Loop([{ role: 'user', content: 'go' }], ${ports('features: { featureOn: () => false }, ')})`,
            "expect(result).toMatchObject({ kind: 'final', content: 'fine' })",
            `expect((model.calls[0]!.tools ?? []).map((t) => t.name)).not.toContain(${str(gated)})`,
            "expect(model.calls[1]!.messages.find((m) => m.role === 'tool')!.content).toMatch(/Unknown tool/)",
            'expect(calls).toEqual([])',
          )
        }, '})')
      }
    }, '})')
    code.blank()
  }
  const names = Object.keys(d.loops ?? {})
  const imports = [
    ...names.flatMap((n) => [value('./loops.js', `run${loopName(n)}Loop`), value('./loops.js', `resume${loopName(n)}Loop`), value('./loops.js', `${upperSnake(n)}_LOOP`)]),
    value('vitest', 'describe'),
    value('vitest', 'expect'),
    value('vitest', 'it'),
    value(RT, 'createMemorySettingsStore'),
    value(RT, 'wrapUntrusted'),
    value(KIT, 'scriptedModel'),
  ]
  void camel
  return assemble(header, code.toString().replace(/\n+$/, ''), imports.map((c) => ({ ...c, module: c.module.startsWith('./') ? `../src/${c.module.slice(2)}` : c.module })))
}

/** The files of a design's loops; none for a design without. */
export function loopFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.loops || Object.keys(d.loops).length === 0) return []
  return [
    { path: 'src/loops.ts', content: loopsFile(d, header) },
    { path: 'test/loops.test.ts', content: loopsTestFile(d, header) },
  ]
}
