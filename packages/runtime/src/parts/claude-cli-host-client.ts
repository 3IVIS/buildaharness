// An ILLMClient over a host that runs the `claude -p` command itself (a desktop shell whose native side builds the arguments, starts the process
// and keeps the tool server), as opposed to claude-cli-client.ts, where this side starts the process. The host is a port; the prompt, the reading
// of the reply and the fence stripping are the shared protocol, so both clients turn a transcript into a prompt and read its reply identically.
// DEVELOPER TESTING ONLY, as the other client: not for end users and not with anyone else's credentials.
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition, ToolStepEvent } from '../llm-client'
import { buildClaudePrompt, CLAUDE_TOO_OLD, parseClaudeCliOutput, stripJsonCodeFence } from './claude-cli-protocol'

export interface ClaudeHostCall {
  systemPrompt: string
  prompt: string
  /** Null when the call names none, so the CLI uses its own default (an empty --model is rejected). */
  model: string | null
}

export interface ClaudeHostToolOutcome {
  stdout: string
  /** An action the tool server staged during the call, as the JSON text of its record. */
  stagedAction?: string
}

/** What the native side offers. A call that may be stopped carries the id `newRequestId` made, so `cancel` can end that process. */
export interface ClaudeHost {
  /** One plain call; resolves to the CLI's JSON stdout. */
  runPlain(call: ClaudeHostCall & { requestId: string | null }): Promise<string>
  /** Ends the process of a plain call. Failures are the host's to swallow. */
  cancel(requestId: string | null): void
  newRequestId(): string
  /** One call with the tool server wired in. `onToolStep` gets each step as it happens (the host subscribes and unsubscribes around the call). */
  runWithTools(call: ClaudeHostCall, onToolStep?: (event: ToolStepEvent) => void): Promise<ClaudeHostToolOutcome>
}

export interface ClaudeHostClientOptions {
  host: ClaudeHost
  /** Whether a call with tools is allowed. Absent: such a call throws `unavailableMessage`. */
  fileTools?: boolean
  unavailableMessage?: string
  /** Turns a staged action's record text into the response that carries it to the caller's loop. Required for tool calls to surface one. */
  stagedResponse?: (recordJson: string) => LLMStructuredResponse
}

// A host may reject with a bare string (a Tauri command does), which the error classifier cannot read; this one must reach the person.
const asHostError = (error: unknown): unknown => (error === CLAUDE_TOO_OLD ? new Error(CLAUDE_TOO_OLD) : error)

const modelOf = (options: ChatOptions): string | null => options.model?.trim() || null

export class ClaudeHostClient implements ILLMClient {
  /** Runs its own tool loop inside `claude -p`; it cannot return tool calls to a caller's loop. */
  readonly nativeToolCalls = false

  constructor(private readonly options: ClaudeHostClientOptions) {}

  async *callChat(messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<string> {
    yield await this.callChatSync(messages, options)
  }

  async callChatSync(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const { systemPrompt, prompt } = buildClaudePrompt(messages)
    const signal = options.signal
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError')
    const requestId = signal ? this.options.host.newRequestId() : null
    const onAbort = (): void => this.options.host.cancel(requestId)
    signal?.addEventListener('abort', onAbort, { once: true })
    let stdout: string
    try {
      stdout = await this.options.host.runPlain({ systemPrompt, prompt, model: modelOf(options), requestId })
    } catch (error) {
      throw asHostError(error)
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
    const { reply, usage } = parseClaudeCliOutput(stdout)
    if (usage) options.onUsage?.(usage)
    return reply
  }

  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    if (!tools || tools.length === 0) {
      const content = await this.callChatSync(messages, options)
      return { content: options.structuredOutput ? stripJsonCodeFence(content) : content }
    }
    if (!this.options.fileTools) throw new Error(this.options.unavailableMessage ?? 'ClaudeHostClient does not support tool calls unless fileTools is enabled')
    const { systemPrompt, prompt } = buildClaudePrompt(messages)
    const outcome = await this.options.host.runWithTools({ systemPrompt, prompt, model: modelOf(options) }, options.onToolStep).catch((error: unknown) => {
      throw asHostError(error)
    })
    if (outcome.stagedAction && this.options.stagedResponse) return this.options.stagedResponse(outcome.stagedAction)
    const { reply, usage } = parseClaudeCliOutput(outcome.stdout)
    if (usage) options.onUsage?.(usage)
    return { content: reply }
  }
}

/** A client over a host that runs `claude`; see ClaudeHostClient. */
export const createClaudeHostClient = (options: ClaudeHostClientOptions): ClaudeHostClient => new ClaudeHostClient(options)
