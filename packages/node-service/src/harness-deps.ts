// What the operator can give the harness nodes beyond the defaults (no model, no tool found).
import { accessSync, constants } from 'node:fs'
import type { ModelCallMeta } from './harness-api'
import { delimiter, join } from 'node:path'

/** `shutil.which(tool) is not None`: whether an executable of that name is on PATH. */
export function probeOnPath(tool: string, path = process.env.PATH ?? ''): boolean {
  if (!/^[A-Za-z0-9._+-]+$/.test(tool)) return false
  return path.split(delimiter).some((dir) => {
    if (!dir) return false
    try {
      accessSync(join(dir, tool), constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

/** A model call on an OpenAI-compatible chat endpoint (LiteLLM, say): the prompt as one user message, temperature 0. */
export function chatCompletionClient(baseUrl: string, apiKey: string | undefined, fetcher: typeof fetch = fetch) {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`
  return async (prompt: string, model: string, meta?: ModelCallMeta): Promise<string> => {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'user', content: prompt }], ...(meta ? { metadata: langfuseMetadata(meta) } : {}) }),
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`model endpoint answered ${response.status}`)
    const json = (await response.json()) as { choices?: { message?: { content?: unknown } }[] }
    const content = json.choices?.[0]?.message?.content
    if (typeof content !== 'string') throw new Error('model endpoint gave no text')
    return content
  }
}

/**
 * The request metadata LiteLLM's Langfuse callback reads: `existing_trace_id` (+ `parent_observation_id`) puts the
 * generation inside the flow's trace; without a trace id the generation is a top-level one, named after the node.
 */
export function langfuseMetadata(meta: ModelCallMeta): Record<string, string> {
  return {
    generation_name: `harness:${meta.nodeType}`,
    ...(meta.traceId ? { existing_trace_id: meta.traceId } : {}),
    ...(meta.traceId && meta.parentObservationId ? { parent_observation_id: meta.parentObservationId } : {}),
    harness_run_id: meta.runId,
  }
}
