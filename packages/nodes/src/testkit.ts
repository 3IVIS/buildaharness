// For testing one node or flow without a model, a disk or a network.
import { InMemoryAdapter } from '@buildaharness/runtime'
import type { ChatMessage, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import type { NodeEnv, NodeEvent, NodeFunction, NodePorts } from './contract'

export interface ModelCall {
  messages: ChatMessage[]
  tools?: ToolDefinition[]
}

type Reply = string | LLMStructuredResponse
const textOf = (reply: Reply) => (typeof reply === 'string' ? reply : reply.content)

/** A model that gives the replies in order and keeps what it was asked. */
export function scriptedModel(replies: Reply[]): ILLMClient & { calls: ModelCall[] } {
  const calls: ModelCall[] = []
  const next = (messages: ChatMessage[], tools?: ToolDefinition[]): Reply => {
    // copied: a caller may go on appending to the same array
    calls.push(structuredClone({ messages, ...(tools ? { tools } : {}) }))
    const reply = replies[calls.length - 1]
    if (reply === undefined) throw new Error(`scripted model: no reply left for call ${calls.length}`)
    return reply
  }
  return {
    calls,
    async *callChat(messages) {
      yield textOf(next(messages))
    },
    callChatSync: async (messages) => textOf(next(messages)),
    callChatStructured: async (messages, tools) => {
      const reply = next(messages, tools)
      return typeof reply === 'string' ? { content: reply } : reply
    },
  }
}

/** Every port, held in memory. The http port refuses unless replaced. */
export function fakePorts(overrides: Partial<NodePorts> = {}): NodePorts {
  const files = new Map<string, string>()
  return {
    model: scriptedModel([]),
    storage: new InMemoryAdapter({ scope: 'thread', namespace: 'test' }),
    files: {
      readTextFile: async (path) => files.get(path),
      writeTextFile: async (path, contents) => void files.set(path, contents),
      removeFile: async (path) => void files.delete(path),
      mkdir: async () => {},
      readDir: async (path) =>
        [...files.keys()].filter((f) => f.startsWith(`${path}/`) && !f.slice(path.length + 1).includes('/')).map((f) => f.slice(path.length + 1)),
    },
    http: async (url) => {
      throw new Error(`fake http port: no network in a test (${String(url)})`)
    },
    clock: { now: () => 0 },
    ...overrides,
  }
}

/** Runs a node and returns its output with the events it emitted. */
export async function runNode<I, O, C>(node: NodeFunction<I, O, C>, input: I, env: NodeEnv<C> = {}): Promise<{ output: O; events: NodeEvent[] }> {
  const events: NodeEvent[] = []
  const output = await node(input, {
    ...env,
    emit: (event) => {
      events.push(event)
      env.emit?.(event)
    },
  })
  return { output, events }
}

export interface Recording {
  node: string
  input: unknown
  config?: unknown
  settings?: NodeEnv['settings']
  fragments?: Record<string, string>
  modelCalls: (ModelCall & { reply: Reply })[]
  output: unknown
  events: NodeEvent[]
}

/** Runs a node and keeps what is needed to run it again without its model. Other ports are not recorded. */
export async function record<I, O, C>(node: NodeFunction<I, O, C>, input: I, env: NodeEnv<C> = {}): Promise<Recording> {
  const modelCalls: Recording['modelCalls'] = []
  const model = env.ports?.model
  const keep = (messages: ChatMessage[], tools: ToolDefinition[] | undefined) => {
    const call = structuredClone({ messages, ...(tools ? { tools } : {}) })
    return <R extends Reply>(reply: R): R => {
      modelCalls.push({ ...call, reply: structuredClone(reply) })
      return reply
    }
  }
  const recording: ILLMClient | undefined = model && {
    nativeToolCalls: model.nativeToolCalls,
    async *callChat(messages, options) {
      const done = keep(messages, undefined)
      let text = ''
      for await (const token of model.callChat(messages, options)) {
        text += token
        yield token
      }
      done(text)
    },
    callChatSync: async (messages, options) => {
      const done = keep(messages, undefined)
      return done(await model.callChatSync(messages, options))
    },
    callChatStructured: async (messages, tools, options) => {
      const done = keep(messages, tools)
      return done(await model.callChatStructured(messages, tools, options))
    },
  }
  const { output, events } = await runNode(node, input, { ...env, ports: { ...env.ports, ...(recording ? { model: recording } : {}) } })
  return structuredClone({ node: node.ref, input, config: env.config, settings: env.settings, fragments: env.fragments, modelCalls, output, events })
}

/** Runs the node again on a recording. Fails if the node now asks the model something else. */
export async function replay<I, O, C>(node: NodeFunction<I, O, C>, recording: Recording, env: NodeEnv<C> = {}): Promise<{ output: O; events: NodeEvent[] }> {
  if (node.ref !== recording.node) throw new Error(`replay: the recording is of ${recording.node}, not ${node.ref}`)
  const scripted = scriptedModel(recording.modelCalls.map((c) => c.reply))
  const check = () => {
    const made = scripted.calls.length - 1
    const { reply: _, ...expected } = recording.modelCalls[made]!
    if (JSON.stringify(scripted.calls[made]) !== JSON.stringify(expected)) {
      throw new Error(`replay: model call ${made + 1} differs from the recording`)
    }
  }
  let differs: unknown
  const verified = <T>(result: T): T => {
    try {
      check()
    } catch (error) {
      differs = error
      throw error
    }
    return result
  }
  const model: ILLMClient = {
    async *callChat(messages) {
      for await (const token of scripted.callChat(messages)) yield verified(token)
    },
    callChatSync: async (messages) => verified(await scripted.callChatSync(messages)),
    callChatStructured: async (messages, tools) => verified(await scripted.callChatStructured(messages, tools)),
  }
  const result = await runNode(node, recording.input as I, {
    config: recording.config as C,
    settings: recording.settings,
    fragments: recording.fragments,
    ...env,
    ports: { ...fakePorts(), ...env.ports, model },
  })
  // a node that fails open would otherwise hide the difference
  if (differs) throw differs
  return result
}
