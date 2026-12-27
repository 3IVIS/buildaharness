import { withCacheCounts, type ChatMessage, type TokenUsage, type ToolCallResult } from './llm-client'

export type AnthropicContentBlock =
  | { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; cache_control?: { type: 'ephemeral' } }
  | { type: 'tool_result'; tool_use_id: string; content: string; cache_control?: { type: 'ephemeral' } }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string }; cache_control?: { type: 'ephemeral' } }

export interface AnthropicMessage {
  role: 'user' | 'assistant'
  content: string | AnthropicContentBlock[]
}

/**
 * Anthropic's Messages API takes `system` as a separate top-level string (not a
 * message with role 'system'), and expects a tool result back as a `user`
 * message containing a `tool_result` block keyed by `tool_use_id` — not a
 * message with role 'tool'. This reshapes our role-based ChatMessage[] into
 * that wire format. Consecutive 'tool' messages are batched into a single
 * user message with multiple tool_result blocks, matching how the API expects
 * the results of a multi-tool-call turn to come back in one round trip.
 *
 * Shared by LLMClient (the self-hosted-proxy client) and AnthropicLLMClient
 * (direct-to-API) so the two Anthropic-shaped clients can't silently drift apart.
 */
export function buildAnthropicMessages(messages: ChatMessage[]): { system?: string; messages: AnthropicMessage[] } {
  const systemParts: string[] = []
  const anthropicMessages: AnthropicMessage[] = []

  for (const m of messages) {
    if (m.role === 'system') {
      systemParts.push(m.content)
      continue
    }

    if (m.role === 'tool') {
      const block: AnthropicContentBlock = { type: 'tool_result', tool_use_id: m.toolCallId ?? '', content: m.content }
      const last = anthropicMessages[anthropicMessages.length - 1]
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every(b => b.type === 'tool_result')) {
        last.content.push(block)
      } else {
        anthropicMessages.push({ role: 'user', content: [block] })
      }
      continue
    }

    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const blocks: AnthropicContentBlock[] = []
      if (m.content) blocks.push({ type: 'text', text: m.content })
      for (const tc of m.toolCalls) blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input })
      anthropicMessages.push({ role: 'assistant', content: blocks })
      continue
    }

    if (m.role === 'user' && m.images && m.images.length > 0) {
      const pictures: AnthropicContentBlock[] = m.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } }))
      anthropicMessages.push({ role: 'user', content: [...pictures, { type: 'text', text: m.content }] })
      continue
    }

    anthropicMessages.push({ role: m.role as 'user' | 'assistant', content: m.content })
  }

  return { system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined, messages: anthropicMessages }
}

/**
 * Parses an Anthropic Messages API response's `content` array (text + tool_use blocks) into
 * plain reply text plus structured tool calls. Shared by LLMClient's proxy path and
 * AnthropicLLMClient's direct path — both receive the identical response shape.
 */
export function parseAnthropicContentBlocks(content: unknown): { content: string; toolCalls?: ToolCallResult[] } {
  const contentParts: string[] = []
  const toolCalls: ToolCallResult[] = []
  if (Array.isArray(content)) {
    for (const block of content as Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>) {
      if (block.type === 'text' && block.text) contentParts.push(block.text)
      else if (block.type === 'tool_use' && block.id && block.name) {
        toolCalls.push({ id: block.id, name: block.name, input: block.input ?? {} })
      }
    }
  }
  return { content: contentParts.join(''), toolCalls: toolCalls.length > 0 ? toolCalls : undefined }
}

/** Puts a cache breakpoint on the last content block of the last message, so everything before it is cached for the next call. */
export function markLastBlockCacheable(messages: AnthropicMessage[]): void {
  const last = messages[messages.length - 1]
  if (!last) return
  if (typeof last.content === 'string') {
    last.content = [{ type: 'text', text: last.content, cache_control: { type: 'ephemeral' } }]
  } else if (last.content.length > 0) {
    last.content[last.content.length - 1] = { ...last.content[last.content.length - 1], cache_control: { type: 'ephemeral' } }
  }
}

/** A message in OpenAI's shape where it carries pictures (content parts with data URLs); any other message is returned as it is. */
export function withOpenAiImages(m: ChatMessage): ChatMessage | { role: 'user'; content: Array<Record<string, unknown>> } {
  if (m.role !== 'user' || !m.images?.length) return m
  return { role: 'user', content: [{ type: 'text', text: m.content }, ...m.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.data}` } }))] }
}

type OnUsage = ((usage: TokenUsage) => void) | undefined

/** The token counts of a streamed Messages reply, for the direct client and the proxy one alike: `read` each event, `report` at the end.
 *  message_start carries the input counts and every message_delta a running output total, so a later value replaces an earlier one. */
export function anthropicStreamUsage(onUsage: OnUsage): { read(event: any): void; report(): void } {
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  let cacheRead: number | undefined
  let cacheWritten: number | undefined
  return {
    read(event) {
      if (typeof event?.message?.usage?.input_tokens === 'number') inputTokens = event.message.usage.input_tokens
      if (typeof event?.message?.usage?.cache_read_input_tokens === 'number') cacheRead = event.message.usage.cache_read_input_tokens
      if (typeof event?.message?.usage?.cache_creation_input_tokens === 'number') cacheWritten = event.message.usage.cache_creation_input_tokens
      if (typeof event?.usage?.output_tokens === 'number') outputTokens = event.usage.output_tokens
    },
    report() {
      if (inputTokens === undefined && outputTokens === undefined) return
      onUsage?.(withCacheCounts({ inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 }, cacheRead, cacheWritten))
    },
  }
}

/** Reports the usage of a whole (not streamed) Messages reply, which the API always includes. */
export function reportAnthropicUsage(reply: Record<string, unknown>, onUsage: OnUsage): void {
  const usage = reply.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined
  if (!usage || typeof usage.input_tokens !== 'number' || typeof usage.output_tokens !== 'number') return
  // A proxy that runs the CLI can say what the request really cost (total_cost_usd); the API itself does not.
  const reported = typeof reply.total_cost_usd === 'number' ? { costUsd: reply.total_cost_usd } : {}
  onUsage?.({ ...withCacheCounts({ inputTokens: usage.input_tokens, outputTokens: usage.output_tokens }, usage.cache_read_input_tokens, usage.cache_creation_input_tokens), ...reported })
}
