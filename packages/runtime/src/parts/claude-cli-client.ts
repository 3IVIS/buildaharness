// An ILLMClient over the local `claude -p` command. The process and the loopback socket of the read-only tool gate are ports,
// so this file imports nothing of Node and can sit in the browser-safe runtime; app-node has the Node ports and a desktop shell
// supplies its own. DEVELOPER TESTING ONLY, as the app's own client: not for end users and not with anyone else's credentials.
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition, ToolStepEvent } from '../llm-client'
import {
  answerClaudeToolGate,
  buildClaudeMcpConfig,
  buildClaudePlainArgs,
  buildClaudePrompt,
  buildClaudeStreamArgs,
  claudeFailureMessage,
  createClaudeStreamReader,
  parseClaudeCliOutput,
  stripJsonCodeFence,
  type ClaudeToolGateHandlers,
  type ParsedClaudeCliOutput,
} from './claude-cli-protocol'

/** What a running process reports. Text arrives as decoded strings, a chunk at a time. */
export interface ProcessEvents {
  onStdout(text: string): void
  onStderr(text: string): void
  /** The process could not run (for example no such command). */
  onError(error: Error): void
  /** The process ended; the code is null when it was killed. */
  onClose(code: number | null): void
}

/** Starts a command with no input, in the given folder, and reports its output. The Node port is `nodeProcessRunner` in app-node. */
export interface ProcessRunner {
  spawn(command: string, args: string[], options: { cwd: string }, events: ProcessEvents): { kill(): void }
}

/**
 * A listener on a loopback port that answers the tool gate's requests, one line in and one line out. `handle` never rejects.
 * The host decodes text, splits lines, skips blank ones, writes `reply + "\n"`, and must survive a peer that resets its connection.
 */
export interface ToolGateHost {
  listen(handle: (requestLine: string) => Promise<string>): Promise<{ port: number; close(): void }>
}

/** What the tool server (the MCP server the `claude` process starts) needs to know. The app owns its names, environment and folders. */
export interface ClaudeToolSurface {
  /** Whether a call with tools can be made. When it is not, the call throws `unavailableMessage`. Read at each call. */
  available(): boolean
  unavailableMessage: string
  /** The folder the tools work in. */
  workspaceRoot(): string
  /** The command that starts the tool server. Read at each call, before the gate starts. */
  server(): { command: string; args: string[] }
  /** The environment of the tool server. `TOOL_GATE_PORT` is added to it after yours, and wins. */
  env(context: { workspaceRoot: string; lastUserMessage: string }): Record<string, string>
  /** After a call: a response of its own (for example an action the tool server staged), or undefined for the plain reply. Gets the time the call started. */
  afterCall?(context: { workspaceRoot: string; startedAt: number }): Promise<LLMStructuredResponse | undefined>
}

export interface ClaudeCliClientOptions {
  runner: ProcessRunner
  /** The command; the default `claude` is looked up on PATH by the runner. */
  claudePath?: string
  /** The folder every process runs in: one with no project instructions, MCP file or skills for the CLI to load. */
  cwd: string
  /** Default `--model` when a call names none. */
  model?: string
  /** Required for calls with tools. */
  gate?: ToolGateHost
  tools?: ClaudeToolSurface
}

/** Ends the process when the signal aborts, so a call nobody wants stops using the model; the call then rejects as any killed run does. */
function killOnAbort(proc: { kill(): void }, signal?: AbortSignal): void {
  if (!signal) return
  if (signal.aborted) proc.kill()
  else signal.addEventListener('abort', () => proc.kill(), { once: true })
}

export class ClaudeCliClient implements ILLMClient {
  /** Runs its own tool loop inside `claude -p`; it cannot return tool calls to a caller's loop. */
  readonly nativeToolCalls = false
  /** The concrete model the last call reported running against. Undefined until a call reports one. */
  resolvedModelId?: string
  private readonly claudePath: string

  constructor(private readonly options: ClaudeCliClientOptions) {
    this.claudePath = options.claudePath ?? 'claude'
  }

  async *callChat(messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<string> {
    yield await this.callChatSync(messages, options)
  }

  async callChatSync(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const { systemPrompt, prompt } = buildClaudePrompt(messages)
    const args = buildClaudePlainArgs({ systemPrompt, prompt, model: options.model ?? this.options.model })
    const { reply, usage, model: resolved } = await this.invoke(args, undefined, options.signal)
    if (resolved) this.resolvedModelId = resolved
    if (usage) options.onUsage?.(usage)
    return reply
  }

  /**
   * With tools, wires the tool server into one `claude -p` call and lets the CLI's own loop call them. Without tools it is a plain
   * call whose JSON reply loses a wrapping code fence when `structuredOutput` was asked for. Every read-only tool call is first put
   * to the caller through the gate (`onToolProposal`); the gate fails open.
   */
  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    if (!tools || tools.length === 0) {
      const content = await this.callChatSync(messages, options)
      return { content: options.structuredOutput ? stripJsonCodeFence(content) : content }
    }
    const surface = this.options.tools
    if (!surface || !surface.available()) {
      throw new Error(surface?.unavailableMessage ?? 'ClaudeCliClient does not support tool calls unless it has a tool surface configured')
    }
    if (!this.options.gate) throw new Error('ClaudeCliClient needs a tool gate host to make a call with tools')

    const { systemPrompt, prompt } = buildClaudePrompt(messages)
    const workspaceRoot = surface.workspaceRoot()
    const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
    const server = surface.server()
    const handlers: ClaudeToolGateHandlers = { onToolProposal: options.onToolProposal, onToolResult: options.onToolResult, onToolExecute: options.onToolExecute }
    const gate = await this.options.gate.listen((line) => answerClaudeToolGate(line, handlers))
    try {
      const mcpConfig = buildClaudeMcpConfig({
        command: server.command,
        args: server.args,
        env: { WORKSPACE_ROOT: workspaceRoot, TOOL_GATE_PORT: String(gate.port), ...surface.env({ workspaceRoot, lastUserMessage }) },
      })
      const args = buildClaudeStreamArgs({ systemPrompt, prompt, mcpConfig, model: options.model ?? this.options.model })
      const startedAt = Date.now()
      const { reply, usage, model: resolved } = await this.invoke(args, { onToolStep: options.onToolStep }, options.signal)
      if (resolved) this.resolvedModelId = resolved
      if (usage) options.onUsage?.(usage)
      const own = await surface.afterCall?.({ workspaceRoot, startedAt })
      return own ?? { content: reply }
    } finally {
      gate.close()
    }
  }

  /** `stream` absent: a plain call (one JSON object on stdout). Present: a streamed call, its tool steps going to `onToolStep`. */
  private invoke(args: string[], stream: { onToolStep?: (event: ToolStepEvent) => void } | undefined, signal?: AbortSignal): Promise<ParsedClaudeCliOutput> {
    return new Promise((resolvePromise, reject) => {
      let stdout = ''
      let stderr = ''
      const reader = stream ? createClaudeStreamReader(stream.onToolStep) : undefined
      const proc = this.options.runner.spawn(this.claudePath, args, { cwd: this.options.cwd }, {
        onStdout: (text) => { if (reader) reader.push(text); else stdout += text },
        onStderr: (text) => { stderr += text },
        onError: reject,
        onClose: (code) => {
          if (reader) {
            if (code !== 0) {
              // The result line seen so far; a last line without a newline is not read on a failure, as before.
              reject(new Error(claudeFailureMessage(reader.peekResultLine(), stderr, code)))
              return
            }
            resolvePromise(parseClaudeCliOutput(reader.finish()))
            return
          }
          if (code !== 0) {
            reject(new Error(claudeFailureMessage(stdout, stderr, code)))
            return
          }
          resolvePromise(parseClaudeCliOutput(stdout))
        },
      })
      killOnAbort(proc, signal)
    })
  }
}

/** A client over the `claude` command; see ClaudeCliClient. */
export const createClaudeCliClient = (options: ClaudeCliClientOptions): ClaudeCliClient => new ClaudeCliClient(options)
