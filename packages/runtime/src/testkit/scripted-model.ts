// A model for tests: no network, and the answer is chosen by what is in the request, not by the order of the calls
// (`inOrder` is there for the tests that do want order). Rules are plain data, so a case file can hold them. Matching is
// exact substring routing of a test script to a request; it judges nothing.
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, TokenUsage, ToolCallResult, ToolDefinition } from '../llm-client'
import { raceAbort } from '../stop'

/** What one request said, in the form compared between an app and its exports. */
export interface ObservedCall {
  /** Every system message, joined by a blank line; '' when there is none. */
  system: string
  /** The last user message; '' when there is none. */
  user: string
  temperature?: number
  maxTokens?: number
}

export interface ScriptedCall extends ObservedCall {
  method: 'callChat' | 'callChatSync' | 'callChatStructured'
  /** A copy taken at the call: a caller may go on appending to its own array. */
  messages: ChatMessage[]
  tools?: ToolDefinition[]
  model?: string
  /** `structuredOutput.schema`, when asked for. */
  schema?: Record<string, unknown>
}

/** A string is the reply text. */
export type ScriptedReply =
  | string
  | {
      content?: string
      /** Sent as the reply text, as JSON. Not with `content`. */
      json?: unknown
      /** Only callChatStructured gives these back. */
      toolCalls?: ToolCallResult[]
      /** The call fails with this message instead of answering. */
      fail?: string
      /** Reported through `onUsage`, for tests of cost and spending caps. */
      usage?: TokenUsage
    }

/** All the given conditions must hold. A list of strings means every one of them. */
export interface ScriptedWhen {
  system?: string | string[]
  user?: string | string[]
  /** A tool of this name is offered. */
  tool?: string
  /** The conversation already holds (true) or does not yet hold (false) a tool result. */
  afterTool?: boolean
}

export interface ScriptedRule {
  /** Absent: every call. */
  when?: ScriptedWhen
  /** Given to every matching call. */
  reply?: ScriptedReply
  /** Given to matching calls one each; once used up, the rule no longer matches. Instead of `reply`. */
  replies?: ScriptedReplyEntry[]
}

/**
 * One entry of `replies`: a reply, or `{ when, reply }` that is given only to a call whose request holds the `system`/`user`
 * texts. A call takes the first unused entry it fits, so calls that arrive at once (a judge asked the same question twice in
 * parallel, a third time on disagreement) are scripted by what they ask, not by which comes first.
 */
export type ScriptedReplyEntry = ScriptedReply | { when: Pick<ScriptedWhen, 'system' | 'user'>; reply: ScriptedReply }

const isWhenEntry = (e: ScriptedReplyEntry): e is { when: Pick<ScriptedWhen, 'system' | 'user'>; reply: ScriptedReply } =>
  typeof e === 'object' && e !== null && 'when' in e && 'reply' in e

/** For answers data cannot express (built from the request, held back, or a particular error). Undefined: no answer. */
export type ReplyFunction = (call: ScriptedCall) => ScriptedReply | undefined | Promise<ScriptedReply | undefined>

export interface ScriptedModel extends ILLMClient {
  readonly calls: ScriptedCall[]
  /** Calls nothing answered. They failed, but code that survives a failed call hides that: check this is empty. */
  readonly unmatched: ScriptedCall[]
}

const joinSystem = (messages: readonly { role: string; content: string }[]): string =>
  messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
const lastUser = (messages: readonly { role: string; content: string }[]): string =>
  [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''

export function observeCall(call: ObservedCall): ObservedCall {
  return {
    system: call.system,
    user: call.user,
    ...(call.temperature !== undefined ? { temperature: call.temperature } : {}),
    ...(call.maxTokens !== undefined ? { maxTokens: call.maxTokens } : {}),
  }
}

/** The same observation from the body of an OpenAI-compatible chat request, as a recording endpoint for an export sees it. */
export function observeRequest(body: unknown): ObservedCall {
  const b = (body ?? {}) as { messages?: { role: string; content: unknown }[]; temperature?: unknown; max_tokens?: unknown; max_completion_tokens?: unknown }
  const messages = (b.messages ?? []).map((m) => ({
    role: m.role === 'developer' ? 'system' : m.role,
    // content may be a list of parts
    content: typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p) => (p as { text?: string }).text ?? '').join('') : '',
  }))
  const maxTokens = b.max_tokens ?? b.max_completion_tokens
  return observeCall({
    system: joinSystem(messages),
    user: lastUser(messages),
    ...(typeof b.temperature === 'number' ? { temperature: b.temperature } : {}),
    ...(typeof maxTokens === 'number' ? { maxTokens } : {}),
  })
}

const all = (text: string, wanted: string | string[] | undefined): boolean =>
  wanted === undefined || (Array.isArray(wanted) ? wanted : [wanted]).every((part) => text.includes(part))

function matches(when: ScriptedWhen = {}, call: ScriptedCall): boolean {
  return (
    all(call.system, when.system) &&
    all(call.user, when.user) &&
    (when.tool === undefined || (call.tools ?? []).some((t) => t.name === when.tool)) &&
    (when.afterTool === undefined || call.messages.some((m) => m.role === 'tool') === when.afterTool)
  )
}

function fromRules(rules: readonly ScriptedRule[]): ReplyFunction {
  rules.forEach((rule, i) => {
    if ((rule.reply === undefined) === (rule.replies === undefined)) throw new Error(`scripted model: rule ${i + 1} needs either reply or replies`)
  })
  const taken = rules.map(() => new Set<number>())
  return (call) => {
    for (const [i, rule] of rules.entries()) {
      if (!matches(rule.when, call)) continue
      if (rule.replies === undefined) return rule.reply
      const at = rule.replies.findIndex((e, k) => !taken[i]!.has(k) && (!isWhenEntry(e) || matches(e.when, call)))
      if (at < 0) continue
      taken[i]!.add(at)
      const entry = rule.replies[at]!
      return isWhenEntry(entry) ? entry.reply : entry
    }
    return undefined
  }
}

/** The replies one each, in the order the calls arrive. */
export function inOrder(replies: readonly ScriptedReply[]): ReplyFunction {
  let next = 0
  return () => (next < replies.length ? replies[next++] : undefined)
}

const start = (text: string): string => JSON.stringify(text.length > 120 ? `${text.slice(0, 120)}…` : text)

/** An `ILLMClient` answering from rules (the first that matches wins) or from a function. */
export function scriptedModel(script: readonly ScriptedRule[] | ReplyFunction): ScriptedModel {
  const answer = typeof script === 'function' ? script : fromRules(script)
  const calls: ScriptedCall[] = []
  const unmatched: ScriptedCall[] = []

  async function ask(method: ScriptedCall['method'], messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    const copy = structuredClone(messages)
    const call: ScriptedCall = {
      method,
      messages: copy,
      ...observeCall({ system: joinSystem(copy), user: lastUser(copy), temperature: options.temperature, maxTokens: options.maxTokens }),
      ...(tools ? { tools: structuredClone(tools) } : {}),
      ...(options.model !== undefined ? { model: options.model } : {}),
      ...(options.structuredOutput ? { schema: structuredClone(options.structuredOutput.schema) } : {}),
    }
    calls.push(call)
    const { signal } = options
    const stopped = (): unknown => signal!.reason ?? new Error('scripted model: aborted')
    if (signal?.aborted) throw stopped()
    const work = Promise.resolve(answer(call))
    const reply = await (signal ? raceAbort(work, signal) : work)
    if (reply === undefined) {
      unmatched.push(call)
      throw new Error(`scripted model: no reply for call ${calls.length} (system ${start(call.system)}, user ${start(call.user)})`)
    }
    if (typeof reply === 'string') return { content: reply }
    if (reply.usage) options.onUsage?.({ ...reply.usage })
    if (reply.fail !== undefined) throw new Error(reply.fail)
    return {
      content: reply.json !== undefined ? JSON.stringify(reply.json) : (reply.content ?? ''),
      ...(reply.toolCalls ? { toolCalls: structuredClone(reply.toolCalls) } : {}),
    }
  }

  return {
    calls,
    unmatched,
    async *callChat(messages, options) {
      yield (await ask('callChat', messages, undefined, options)).content
    },
    callChatSync: async (messages, options) => (await ask('callChatSync', messages, undefined, options)).content,
    callChatStructured: (messages, tools, options) => ask('callChatStructured', messages, tools, options),
  }
}

/**
 * A model that asks a real client instead of following a script, recording its calls the same way, so a case can be run with real
 * answers. Cases are written for scripted answers: what the app does with a real model varies from run to run.
 */
export function liveModel(client: ILLMClient): ScriptedModel {
  return scriptedModel(async (call) => {
    const options: ChatOptions = { ...(call.temperature !== undefined ? { temperature: call.temperature } : {}), ...(call.maxTokens !== undefined ? { maxTokens: call.maxTokens } : {}), ...(call.model !== undefined ? { model: call.model } : {}), ...(call.schema ? { structuredOutput: { schema: call.schema } } : {}) }
    if (call.method === 'callChatStructured') {
      const r = await client.callChatStructured(call.messages, call.tools, options)
      return { content: r.content, ...(r.toolCalls ? { toolCalls: r.toolCalls } : {}) }
    }
    return { content: await client.callChatSync(call.messages, options) }
  })
}
