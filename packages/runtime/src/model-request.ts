// The HTTP side of one model call, the same for every HTTP model client (the proxy's LLMClient, AnthropicLLMClient, OpenAICompatibleLLMClient):
// a bounded POST the caller can cut off, the error for a refused request with the service's own words, and the server-sent events of a
// streamed reply. The clients only shape the request body and read the provider's own fields.
import { FlowExecutionError } from './errors'
import { modelHttpErrorMessage } from './model-error'
import { linkAbortSignal, withRequestTimeout } from './request-timeout'

export interface ModelPost {
  fetchImpl: typeof fetch
  url: string
  headers: Record<string, string>
  body: unknown
  timeoutMs: number
  signal?: AbortSignal
  /** Names the client in the errors it throws. */
  nodeId: string
}

/** The words the service gave for refusing: `{ error: { message } }` (the providers) or `{ error: "…" }` (the proxy). Nothing when it gave none. */
async function serviceWords(response: Response): Promise<string | undefined> {
  const body = (await response.json()) as { error?: unknown } | undefined
  const error = body?.error
  if (typeof error === 'string') return error
  const message = (error as { message?: unknown } | undefined)?.message
  return typeof message === 'string' ? message : undefined
}

/**
 * A browser says only "Failed to fetch" (Node "fetch failed") when nothing answered, which tells a person nothing. Said plainly, with the
 * original words kept at the end, which `needsConnection` and the error classifiers read.
 */
function unreachable(error: unknown): never {
  if (!(error instanceof TypeError)) throw error
  throw new TypeError(`Couldn't reach the model service. Check your network, then try again (${error.message})`, { cause: error })
}

/** POSTs a model request. The wait for the response headers is bounded and the request aborted on timeout; a refused request throws. */
export async function postModelRequest({ fetchImpl, url, headers, body, timeoutMs, signal, nodeId }: ModelPost): Promise<Response> {
  const controller = new AbortController()
  linkAbortSignal(controller, signal)
  const response = await withRequestTimeout(
    fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal }).catch(unreachable),
    timeoutMs, nodeId, 'waiting for the model to respond', () => controller.abort(),
  )
  if (!response.ok) {
    // An unreadable or stalled error body costs only the service's words, never the status.
    const said = await withRequestTimeout(serviceWords(response), timeoutMs, nodeId, 'while reading the error', () => controller.abort()).catch(() => undefined)
    throw new FlowExecutionError({ nodeId, message: modelHttpErrorMessage(response.status, said), cause: { status: response.status } })
  }
  return response
}

/** A whole non-streamed reply body, bounded like the wait for its headers. */
export function readModelJson(response: Response, timeoutMs: number, nodeId: string): Promise<unknown> {
  return withRequestTimeout(
    response.json().catch((error: unknown) => {
      if (!(error instanceof SyntaxError)) throw error
      throw new SyntaxError('The model service sent a reply that could not be read. Try again, or choose another model', { cause: error })
    }),
    timeoutMs, nodeId, 'while reading the reply',
  )
}

/** The `data:` payloads of a streamed reply, up to `[DONE]`; each gap between chunks is bounded. The connection is freed however the reader stops. */
export async function* sseData(response: Response, gapMs: number, nodeId: string): AsyncIterable<string> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await withRequestTimeout(reader.read(), gapMs, nodeId, 'while streaming the reply')
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const data = line.slice(6).trim()
        if (data === '[DONE]') return
        yield data
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
