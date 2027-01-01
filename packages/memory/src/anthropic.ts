// A Claude model through the official SDK, with structured outputs. The caller names the model.
import Anthropic from '@anthropic-ai/sdk'
import type { Model } from './types.js'

/** Structured outputs want every object closed and every choice typed. */
function closed(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(closed)
  if (!schema || typeof schema !== 'object') return schema
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, closed(v)]))
  if (out.type === 'object') out.additionalProperties = false
  if (Array.isArray(out.enum) && !out.type) out.type = 'string'
  return out
}

export function anthropic(o: {
  model: string
  /** Defaults to the SDK's own resolution: ANTHROPIC_API_KEY or a signed-in profile. */
  client?: Anthropic
  maxTokens?: number
  /** Anything else for the request, such as `thinking` or `output_config.effort`. */
  params?: Partial<Anthropic.MessageCreateParamsNonStreaming>
  onUsage?: (usage: Anthropic.Usage) => void
}): Model {
  const client = o.client ?? new Anthropic()
  return {
    async complete(system, input, schema) {
      const response = await client.messages.create({
        ...o.params,
        model: o.model,
        max_tokens: o.maxTokens ?? 16000,
        system,
        messages: [{ role: 'user', content: input }],
        output_config: { ...o.params?.output_config, format: { type: 'json_schema', schema: closed(schema) as Record<string, unknown> } },
      })
      o.onUsage?.(response.usage)
      // Anything but a finished answer (cut off, refused, off-schema) is not used.
      if (response.stop_reason !== 'end_turn') throw new Error(`the model gave no usable answer: ${response.stop_reason}`)
      const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      return JSON.parse(text)
    },
  }
}
