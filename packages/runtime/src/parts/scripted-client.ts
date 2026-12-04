/**
 * Part (test and demo support): a deterministic model client that needs no network, key or model. Calls that ask for a structured answer are
 * answered in this order: by `intercept` (a call the app recognises and answers itself, such as a mandatory classification); by the first side
 * call whose marker the system prompt contains (an auxiliary check answered with an inert default, so it never uses up a scripted response);
 * else by the next scripted response in order (a bare string is a final answer without tool calls). Running out of responses throws. Plain chat
 * calls stream `streamChunks` (default one empty chunk). The markers, the intercepts and the name in the error are the app's.
 */
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from '../llm-client'

export interface ScriptedClientScript {
  /** Ordered responses for the calls nothing else answers. */
  responses?: Array<string | LLMStructuredResponse>
  /** Chunks streamed by the plain chat calls. */
  streamChunks?: string[]
  /** `[marker, raw answer]` pairs checked before `sideCalls`. */
  sideResponses?: Array<[string, string]>
}

export interface ScriptedClientPorts {
  /** The inert default answers for auxiliary calls, as `[marker, raw answer]`. */
  sideCalls: Array<[string, string]>
  /** An answer the app gives itself (the content), or undefined to go on. */
  intercept?: (messages: ChatMessage[]) => string | undefined
  /** Names the builder in the error for a missing response. */
  name: string
}

class ScriptedClient implements ILLMClient {
  /** Structured calls that used a scripted response. */
  toolCalls = 0
  private responseIndex = 0

  constructor(private readonly script: ScriptedClientScript, private readonly ports: ScriptedClientPorts) {}

  private get streamChunks(): string[] {
    return this.script.streamChunks && this.script.streamChunks.length > 0 ? this.script.streamChunks : ['']
  }

  async *callChat(_messages: ChatMessage[], _options?: ChatOptions): AsyncIterable<string> {
    for (const chunk of this.streamChunks) yield chunk
  }

  async callChatSync(messages: ChatMessage[], options?: ChatOptions): Promise<string> {
    const chunks: string[] = []
    for await (const chunk of this.callChat(messages, options)) chunks.push(chunk)
    return chunks.join('')
  }

  async callChatStructured(messages: ChatMessage[], _tools?: ToolDefinition[], _options?: ChatOptions): Promise<LLMStructuredResponse> {
    const own = this.ports.intercept?.(messages)
    if (own !== undefined) return { content: own }
    const system = messages.find((m) => m.role === 'system')?.content ?? ''
    const side = [...(this.script.sideResponses ?? []), ...this.ports.sideCalls].find(([marker]) => system.includes(marker))
    if (side) return { content: side[1] }
    this.toolCalls++
    const responses = this.script.responses ?? []
    if (this.responseIndex >= responses.length) {
      throw new Error(`${this.ports.name}: no scripted response for tool-loop call #${this.responseIndex + 1} (scripted ${responses.length})`)
    }
    const next = responses[this.responseIndex++]
    return typeof next === 'string' ? { content: next } : next
  }
}

export function createScriptedClient(script: ScriptedClientScript, ports: ScriptedClientPorts): ILLMClient {
  return new ScriptedClient(script, ports)
}
