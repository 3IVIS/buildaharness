import { FlowExecutionError } from './errors'
import { buildAnthropicMessages, markLastBlockCacheable, parseAnthropicContentBlocks, withOpenAiImages } from './anthropic-message-shape'
import { ANTHROPIC_DEFAULT_MODEL } from './model-defaults'
import { modelHttpErrorMessage } from './model-error'

/** A picture sent with a user message: its media type and its bytes in base64. */
export interface ChatImage {
  mediaType: string
  data: string
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Pictures sent with a 'user' message. Set only for a model that reads pictures; the clients turn them into the provider's own shape. */
  images?: ChatImage[]
  /** Set on a 'tool' message: the id of the tool_use block this is the result for (Anthropic's tool_use_id). Required to round-trip a tool result back to the API. */
  toolCallId?: string
  /** Set on an 'assistant' message that made tool calls (content may be empty): the raw calls, needed to reconstruct the tool_use content blocks when this message is replayed in a later request. */
  toolCalls?: ToolCallResult[]
}

export interface ChatOptions {
  model?: string
  temperature?: number
  maxTokens?: number
  structuredOutput?: { schema: Record<string, unknown> }
  /**
   * Ask the provider to cache the prompt prefix (system text, tool definitions and the conversation so far) so the next call of a growing
   * conversation re-reads it at a fraction of the price. Honoured by AnthropicLLMClient and, for claude-* models, by LLMClient's structured calls through the proxy; other backends ignore it (OpenAI-compatible APIs cache on their own).
   */
  cachePrompt?: boolean
  /**
   * Longest this one call may wait on the endpoint (response headers, a whole non-streamed body, or the gap between
   * streamed chunks) before it fails with a timeout error. Absent: the client's own bound, which for a structuredOutput call
   * (the small JSON side calls: classifier, audit, next steps, ...) is shorter than for a main chat call. Honoured by
   * OpenAICompatibleLLMClient; other backends ignore it.
   */
  timeoutMs?: number
  /**
   * Cuts the call off when it aborts: the request is cancelled rather than left to run to its end. Honoured by AnthropicLLMClient,
   * OpenAICompatibleLLMClient, the proxy's LLMClient and the Node Claude CLI client; other backends ignore it (callers also stop waiting for them).
   */
  signal?: AbortSignal
  /**
   * Called once per tool call as a backend's own internal agentic loop makes it — only
   * meaningful for a backend whose tool loop is otherwise invisible to the caller, e.g.
   * Claude Code's own loop resolving read_file/list_directory/etc. autonomously inside a
   * single `claude -p` subprocess call (see ClaudeCliLLMClient). A backend that doesn't run
   * an internal tool loop itself (the plain Anthropic API client, one call per tool round
   * trip) never calls this — the caller already sees each tool call directly and reports
   * it itself. Raw event, no human-readable summary — that's computed by the caller (see
   * personal-assistant's summarizeToolStep) so this stays a thin, dependency-free type.
   */
  onToolStep?: (event: ToolStepEvent) => void
  /**
   * Called once per call with token usage, when the backend/response actually reports it —
   * optional and best-effort, same "no-op if the caller doesn't listen" convention as
   * onToolStep, chosen over changing callChatSync/callChat's return type so every existing
   * call site and mock keeps compiling unchanged. See LLMClient's doc comments for exactly
   * when each backend can/can't supply this.
   */
  onUsage?: (usage: TokenUsage) => void
  /**
   * Phase D0 (harness_consolidation_and_control_plane_plan.html): called BEFORE a backend's own
   * internal agentic loop actually executes a read-only tool call, when that backend can
   * intercept the call synchronously ahead of execution (see ClaudeCliLLMClient, which blocks
   * its MCP server on this over a loopback socket). This is the propose→gate half of
   * propose→gate→execute — unlike onToolStep (a same-shape but strictly informational,
   * after-the-fact notification), returning `{ decision: 'deny' }` here actually prevents the
   * call from running and the backend must surface the denial to the model as the tool's result.
   * A backend that already surfaces every tool call to the caller directly (one call per tool
   * round trip, e.g. the plain Anthropic API client) never calls this — the caller's own loop
   * gates the call itself before dispatching it. Absent for a caller that doesn't wire it in:
   * every proposal is allowed, i.e. today's behavior, unchanged.
   */
  onToolProposal?: (tool: string, input: Record<string, unknown>) => Promise<ToolProposalDecision>
  /**
   * The propose→gate→execute→**report** half: called AFTER a backend's own internal agentic loop
   * executed a read-only tool call, with the raw text the tool returned (truncated by the sender).
   * Without it a caller sees such a call only as an `onToolStep` announcement — the result stays
   * inside the backend, so nothing downstream (e.g. the answer-claim grounding check) can compare a
   * reply to what the tool actually said. Informational only: the return value is ignored and a
   * throw is swallowed. A backend that hands every tool result to the caller directly (the proxy
   * client) never calls this.
   */
  onToolResult?: (tool: string, input: Record<string, unknown>, resultText: string, ok: boolean, notFound?: boolean) => void | Promise<void>
  /**
   * Lets the caller execute a read-only network tool (fetch_url / web_search) itself instead of the
   * backend doing it inside its own subprocess. Return the text the model should see as the tool's
   * result — already trust-wrapped and injection-checked by the caller — or `undefined` to decline,
   * in which case the backend runs the tool itself exactly as before. Throwing reports the tool as
   * failed with the thrown message. Why: a backend-side fetch bypasses the caller's own web stack
   * (its SSRF guard, its injected `fetchImpl`, its LLM injection classifier), so those only applied
   * on backends that hand tool calls back one at a time. The proxy client never calls this.
   */
  onToolExecute?: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>
}

export interface ToolStepEvent {
  tool: string
  input: Record<string, unknown>
}

/** See ChatOptions.onToolProposal. `reason` is required on `deny` — a caller surfacing this to
 * the model (or to a human) always needs to say why, never a bare rejection. */
export type ToolProposalDecision = { decision: 'allow' } | { decision: 'deny'; reason: string }

export interface ToolCallResult {
  id: string
  name: string
  input: Record<string, unknown>
}

export interface LLMStructuredResponse {
  content: string
  toolCalls?: ToolCallResult[]
}

/**
 * Anthropic's input_tokens leaves out the tokens read from or written to its prompt cache, which come in their own fields; TokenUsage counts
 * them inside inputTokens (cached and written are subsets). With neither field reported the usage is as it was.
 */
export function withCacheCounts(usage: TokenUsage, read: number | undefined, written: number | undefined): TokenUsage {
  if (read === undefined && written === undefined) return usage
  return { ...usage, inputTokens: usage.inputTokens + (read ?? 0) + (written ?? 0), cachedInputTokens: read ?? 0, cacheWriteTokens: written ?? 0 }
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  /** Real dollar cost, when the backend can supply one (e.g. Claude CLI's --output-format json). Absent when only token counts are known — a caller wanting a dollar figure regardless must derive one from a pricing table itself. */
  costUsd?: number
  /** How many of inputTokens were served from the provider's prompt cache — OpenAI-compatible
   * APIs (OpenAI direct, and OpenRouter for providers that support it) report this as
   * usage.prompt_tokens_details.cached_tokens. Absent when the backend doesn't report it at all
   * (not necessarily 0 — see OpenAICompatibleLLMClient's doc comment on where this is parsed). */
  cachedInputTokens?: number
  /** How many of inputTokens were written to the provider's prompt cache on this call (Anthropic bills a write above the plain input rate). Absent when not reported. */
  cacheWriteTokens?: number
}

export interface ToolDefinition {
  name: string
  description?: string
  input_schema: Record<string, unknown>
}

export interface ILLMClient {
  /** False for a backend that runs its own tool loop and cannot return tool calls to the caller (the local `claude -p` client). Absent or true: callChatStructured takes tool definitions and returns tool calls. */
  readonly nativeToolCalls?: boolean
  callChat(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string>
  callChatSync(messages: ChatMessage[], options?: ChatOptions): Promise<string>
  callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse>
}

export class LLMClient implements ILLMClient {
  private proxyUrl: string
  private authToken: string
  private fetchImpl: typeof fetch

  /** `fetchImpl`: injectable fetch (the Tauri webview's CSP blocks the global one to remote hosts; the desktop app passes one made by its Rust side). Defaults to the global fetch. */
  constructor({ proxyUrl, authToken, fetchImpl }: { proxyUrl: string; authToken: string; fetchImpl?: typeof fetch }) {
    this.proxyUrl = proxyUrl
    this.authToken = authToken
    this.fetchImpl = fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  }

  async *callChat(messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<string> {
    const model = options.model || ANTHROPIC_DEFAULT_MODEL
    // Anthropic's API takes `system` top-level and rejects role:'system'/'tool' messages, so
    // reshape for claude-* models (the proxy forwards the body verbatim); OpenAI keeps the raw shape.
    const shaped = model.startsWith('claude-') ? buildAnthropicMessages(messages) : undefined
    const response = await this.fetchImpl(`${this.proxyUrl}/llm/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.authToken}`,
      },
      ...(options.signal ? { signal: options.signal } : {}),
      body: JSON.stringify({
        model,
        messages: shaped ? shaped.messages : messages.map(withOpenAiImages),
        ...(shaped?.system ? { system: shaped.system } : {}),
        stream: true,
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      }),
    })

    if (!response.ok) {
      throw new FlowExecutionError({ nodeId: 'llm-client', message: modelHttpErrorMessage(response.status), cause: { status: response.status } })
    }

    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    // Anthropic's stream always includes usage (message_start's input_tokens, message_delta's
    // running output_tokens — each message_delta supersedes the last, so this is an overwrite,
    // not an accumulation). OpenAI's stream only includes it when the request opts in via
    // `stream_options: { include_usage: true }`, which this call doesn't set (to avoid changing
    // request behavior for a nice-to-have) — usage capture on this streaming path is therefore
    // best-effort, guaranteed only for Anthropic models. callChatStructured's non-streaming path
    // always gets real usage regardless of provider.
    let inputTokens: number | undefined
    let outputTokens: number | undefined
    let cacheRead: number | undefined
    let cacheWritten: number | undefined
    const reportUsage = (): void => {
      if (inputTokens !== undefined || outputTokens !== undefined) {
        options.onUsage?.(withCacheCounts({ inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 }, cacheRead, cacheWritten))
      }
    }

    try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6).trim()
          if (data === '[DONE]') { reportUsage(); return }
          try {
            const parsed = JSON.parse(data)
            if (typeof parsed?.message?.usage?.input_tokens === 'number') inputTokens = parsed.message.usage.input_tokens
            if (typeof parsed?.message?.usage?.cache_read_input_tokens === 'number') cacheRead = parsed.message.usage.cache_read_input_tokens
            if (typeof parsed?.message?.usage?.cache_creation_input_tokens === 'number') cacheWritten = parsed.message.usage.cache_creation_input_tokens
            if (typeof parsed?.usage?.output_tokens === 'number') outputTokens = parsed.usage.output_tokens
            // Anthropic
            const anthropicDelta = parsed?.delta?.text
            if (typeof anthropicDelta === 'string') { yield anthropicDelta; continue }
            // OpenAI
            const openaiDelta = parsed?.choices?.[0]?.delta?.content
            if (typeof openaiDelta === 'string') yield openaiDelta
          } catch {
            // skip malformed chunks
          }
        }
      }
    }
    } finally {
      // Free the connection when the consumer stops early or an error is thrown mid-stream.
      await reader.cancel().catch(() => {})
    }
    reportUsage()
  }

  async callChatSync(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const chunks: string[] = []
    for await (const token of this.callChat(messages, options)) {
      chunks.push(token)
    }
    return chunks.join('')
  }

  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    const model = options.model || ANTHROPIC_DEFAULT_MODEL
    // This path speaks the Anthropic Messages shape (top-level system, input_schema tools, content
    // blocks) and the proxy forwards the body verbatim, so an OpenAI model would get a malformed
    // request and an unparseable reply. Fail clearly instead.
    if (!model.startsWith('claude-')) {
      throw new FlowExecutionError({
        nodeId: 'llm-client',
        message: `callChatStructured supports only claude-* models through the proxy (got "${model}")`,
      })
    }
    const { system, messages: anthropicMessages } = buildAnthropicMessages(messages)
    // With cachePrompt the system text and everything up to the last message are marked for the provider's prompt cache, as AnthropicLLMClient does.
    const cache = options.cachePrompt === true
    const body: Record<string, unknown> = {
      model,
      messages: anthropicMessages,
      stream: false,
      ...(system ? { system: cache ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : system } : {}),
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    }
    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.input_schema }))
    }
    if (cache) markLastBlockCacheable(anthropicMessages)
    const response = await this.fetchImpl(`${this.proxyUrl}/llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.authToken}` },
      body: JSON.stringify(body),
      ...(options.signal ? { signal: options.signal } : {}),
    })
    if (!response.ok) {
      throw new FlowExecutionError({ nodeId: 'llm-client', message: modelHttpErrorMessage(response.status), cause: { status: response.status } })
    }
    const json = await response.json() as Record<string, unknown>
    const { content, toolCalls } = parseAnthropicContentBlocks(json.content)
    // Anthropic's non-streaming response always includes usage — reliable regardless of
    // provider, unlike callChat's best-effort streaming capture above.
    const usage = json.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined
    if (usage && typeof usage.input_tokens === 'number' && typeof usage.output_tokens === 'number') {
      // A proxy that runs the CLI can say what the request really cost (total_cost_usd); the API itself does not.
      const reported = typeof json.total_cost_usd === 'number' ? { costUsd: json.total_cost_usd } : {}
      options.onUsage?.({ ...withCacheCounts({ inputTokens: usage.input_tokens, outputTokens: usage.output_tokens }, usage.cache_read_input_tokens, usage.cache_creation_input_tokens), ...reported })
    }
    return { content, toolCalls }
  }
}
