// defineNode: turns a declaration and a body into the one function that both direct callers and flows call. Input and
// output validation, approval, budget and failure behaviour are applied here, so no caller can leave them out.
import { z } from 'zod'
import type { ChatOptions, ILLMClient } from '@buildaharness/runtime'
import type { NodeContext, NodeEnv, NodeFunction, NodePorts, NodeSpec, ObjectSchema, PortName } from './contract'
import { slotMarker, renderPrompt } from './prompts'
import { resolveSettings, settingProblem } from './settings'

export type NodeErrorCode = 'input' | 'config' | 'setting' | 'port' | 'approval' | 'budget' | 'timeout' | 'output'

export class NodeError extends Error {
  constructor(
    readonly code: NodeErrorCode,
    readonly node: string,
    detail: string,
  ) {
    super(`${node}: ${detail}`)
    this.name = 'NodeError'
  }
}

export function describeZodError(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(value)'}: ${i.message}`).join('; ')
}

/** Throws on a declaration that contradicts itself. */
function checkDeclaration(spec: NodeSpec<ObjectSchema, ObjectSchema, ObjectSchema, PortName>): void {
  const fail = (detail: string) => {
    throw new Error(`node "${spec.id}": ${detail}`)
  }
  if (!spec.id) fail('id is empty')
  if (!Number.isInteger(spec.version) || spec.version < 1) fail('version must be a positive integer')
  if (!['closed', 'open', 'ask'].includes(spec.failure)) fail('failure must be stated: closed, open or ask')
  const failure: string = spec.failure
  if (failure !== 'closed' && typeof spec.fallback !== 'function') fail(`failure "${failure}" needs a fallback`)
  if (spec.kind === 'model') {
    if (!spec.ports.includes('model')) fail('a model node needs the model port')
    if (!Object.keys(spec.prompts ?? {}).length) fail('a model node declares its prompts')
    if (spec.effects.level !== 'none') fail('a model node has no effects; make it a code node')
  }
  if (spec.effects.level === 'irreversible' && spec.approval !== 'required') fail('irreversible effects need approval: "required"')
  if (spec.budget.modelCalls > 0 && !spec.ports.includes('model')) fail('a model call budget needs the model port')
  if (!(spec.budget.timeMs > 0)) fail('budget.timeMs must be above zero')
  for (const [name, prompt] of Object.entries(spec.prompts ?? {})) {
    for (const slot of prompt.slots) if (!prompt.text.includes(slotMarker(slot))) fail(`prompt "${name}" does not mark its slot "${slot}"`)
  }
  for (const [name, setting] of Object.entries(spec.settings ?? {})) {
    const problem = settingProblem(setting, setting.default)
    if (problem) fail(`the default of setting "${name}" ${problem}`)
    if (setting.floor && setting.changedBy.includes('advisor')) fail(`setting "${name}" is a floor, so the advisor may not change it`)
  }
  for (const field of Object.keys(spec.trust ?? {})) if (!(field in spec.input.shape)) fail(`trust names "${field}", which is not an input field`)
}

/** The model port, counting calls and tokens against the node's budget. */
function metered(model: ILLMClient, node: string, budget: { modelCalls: number; tokens?: number }, signal: AbortSignal): ILLMClient {
  let calls = 0
  let tokens = 0
  const take = (options: ChatOptions = {}): ChatOptions => {
    if (calls >= budget.modelCalls) throw new NodeError('budget', node, `its budget of ${budget.modelCalls} model call(s) is used up`)
    if (budget.tokens !== undefined && tokens >= budget.tokens) throw new NodeError('budget', node, `its budget of ${budget.tokens} tokens is used up`)
    calls++
    return {
      ...options,
      signal: options.signal ?? signal,
      onUsage: (usage) => {
        tokens += usage.inputTokens + usage.outputTokens
        options.onUsage?.(usage)
      },
    }
  }
  return {
    nativeToolCalls: model.nativeToolCalls,
    callChat: (messages, options) => model.callChat(messages, take(options)),
    callChatSync: async (messages, options) => model.callChatSync(messages, take(options)),
    callChatStructured: async (messages, tools, options) => model.callChatStructured(messages, tools, take(options)),
  }
}

/** Waits for the work, or rejects as soon as the signal aborts and leaves the work behind. */
function unlessAborted<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    work()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', stop))
  })
}

export function defineNode<
  I extends ObjectSchema,
  O extends ObjectSchema,
  P extends PortName = never,
  C extends ObjectSchema = z.ZodObject<Record<never, never>>,
>(spec: NodeSpec<I, O, C, P>): NodeFunction<z.input<I>, z.output<O>, z.input<C>> {
  const declared = spec as unknown as NodeSpec<ObjectSchema, ObjectSchema, ObjectSchema, PortName>
  checkDeclaration(declared)
  const ref = `${spec.id}@${spec.version}`
  const configSchema: ObjectSchema = spec.config ?? z.object({})

  const parse = (schema: ObjectSchema, value: unknown, code: NodeErrorCode, what: string): any => {
    const result = schema.safeParse(value)
    if (!result.success) throw new NodeError(code, ref, `${what} is not what the node declares (${describeZodError(result.error)})`)
    return result.data
  }

  async function call(rawInput: unknown, env: NodeEnv = {}): Promise<unknown> {
    const input = parse(spec.input, rawInput, 'input', 'input')
    const config = parse(configSchema, env.config ?? {}, 'config', 'config')
    let settings
    try {
      settings = resolveSettings(spec.settings, env.settings)
    } catch (error) {
      throw new NodeError('setting', ref, (error as Error).message)
    }
    const slots = new Set(Object.values(spec.prompts ?? {}).flatMap((p) => p.slots))
    for (const slot of Object.keys(env.fragments ?? {})) {
      // a fragment that goes nowhere would be dropped in silence
      if (!slots.has(slot)) throw new NodeError('setting', ref, `no prompt has a slot "${slot}"`)
    }
    const missing = spec.ports.filter((port) => env.ports?.[port] === undefined)
    if (missing.length) throw new NodeError('port', ref, `needs port(s) ${missing.join(', ')}, which were not supplied`)
    env.signal?.throwIfAborted()

    const request = { node: ref, input, effects: spec.effects }
    // no tick passes without a policy: a stop sent right after the call must not fall between here and the listener below
    const decision = env.policy ? await env.policy(request) : 'allow'
    env.signal?.throwIfAborted()
    if (decision === 'deny') throw new NodeError('approval', ref, 'denied by policy')
    if (spec.approval === 'required' || decision !== 'allow') {
      const approved = await env.approve?.(request)
      if (approved !== true) throw new NodeError('approval', ref, env.approve ? 'not approved' : 'needs approval, and nothing here can give it')
      env.signal?.throwIfAborted()
    }
    if (env.starting) {
      await env.starting()
      env.signal?.throwIfAborted()
    }

    const controller = new AbortController()
    const stop = () => controller.abort(env.signal?.reason)
    env.signal?.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => controller.abort(new NodeError('timeout', ref, `took longer than its ${spec.budget.timeMs} ms`)), spec.budget.timeMs)

    const ports = Object.fromEntries(spec.ports.map((port) => [port, env.ports![port]])) as Pick<NodePorts, P>
    const withModel = ports as Partial<NodePorts>
    if (withModel.model) withModel.model = metered(withModel.model, ref, spec.budget, controller.signal)

    const context: NodeContext<z.output<C>, P> = {
      config,
      settings,
      ports,
      signal: controller.signal,
      prompt: (name) => {
        const prompt = spec.prompts?.[name]
        if (!prompt) throw new Error(`${ref}: no prompt "${name}"`)
        return renderPrompt(prompt, env.fragments)
      },
      emit: (type, data) => {
        if (!spec.events.includes(type)) throw new Error(`${ref}: does not declare "${type}" events`)
        env.emit?.({ type, data })
      },
    }

    try {
      const raw = await unlessAborted(() => spec.run(input, context), controller.signal)
      return parse(spec.output, raw, 'output', 'output')
    } catch (error) {
      // the caller stopping the run is not a failure of the node
      if (env.signal?.aborted || spec.failure === 'closed') throw error
      if (spec.failure === 'ask' && (await env.ask?.({ node: ref, error })) !== true) throw error
      env.signal?.throwIfAborted()
      env.emit?.({ type: 'trace', data: { node: ref, fallback: true, error: error instanceof Error ? error.message : String(error) } })
      return parse(spec.output, spec.fallback!(input, error), 'output', 'fallback output')
    } finally {
      clearTimeout(timer)
      env.signal?.removeEventListener('abort', stop)
    }
  }

  return Object.assign(call, { spec: declared, ref }) as unknown as NodeFunction<z.input<I>, z.output<O>, z.input<C>>
}
