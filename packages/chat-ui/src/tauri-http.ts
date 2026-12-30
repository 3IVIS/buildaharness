import { Channel, invoke } from '@tauri-apps/api/core'
import { declinedError } from './declined'

/**
 * `fetch` for the desktop app: the request is made by the Rust side (src-tauri/src/http_bridge.rs), which adds stored keys
 * where the page wrote their placeholder (see stored-secret.ts). The webview's content-security policy blocks the page's own
 * `fetch` to remote hosts, and there is no CORS from Rust.
 */
type HttpEvent =
  | { type: 'head'; status: number; statusText: string; headers: [string, string][]; url: string }
  | { type: 'chunk'; data: string }
  | { type: 'end' }
  | { type: 'error'; message: string }

export interface TauriFetchOptions {
  /** These are calls to the configured model endpoint: the host may ask the user to confirm a new one. */
  modelEndpoint?: boolean
}

/** How the host begins a refusal (http_bridge.rs): the request never left. */
const REFUSED = 'The request was not sent:'

/** A header value the request cannot carry: nearly always a key or token pasted with a stray character. */
const UNSENDABLE = `${REFUSED} the key or access token (or a header) has a character that cannot be sent. Enter it again in Settings.`

/**
 * The error for what the host said before any response. Only a failure of the network itself is a TypeError, as the web's `fetch` has it: a model
 * client words that as "could not be reached". A refusal, a keychain or an address problem keeps its own words, or the person checks the wrong thing.
 */
function hostError(said: string): Error {
  if (said.startsWith(REFUSED)) return new Error(said)
  // The address guard answers from inside the name lookup, so it arrives wrapped in the network library's words.
  const guarded = /([^:]+ is at [^,]+, an address on this computer or the local network that may not be reached from here)/.exec(said)?.[1]
  if (guarded) return new Error(`${REFUSED} ${guarded.trim()}.`)
  if (said.startsWith('builder error')) return new Error(UNSENDABLE)
  return /^error (sending request|decoding|reading)/.test(said) ? new TypeError(said) : new Error(said)
}

const aborted = (): DOMException => new DOMException('The request was aborted.', 'AbortError')

function decodeBase64(data: string): Uint8Array {
  const text = atob(data)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

export function createTauriFetch(options: TauriFetchOptions = {}): typeof fetch {
  return (input, init) => {
    // `maxRedirections: 0` is how fetchTextSafely asked the HTTP plugin this app used before; both spellings are honoured.
    const extra = init as (RequestInit & { maxRedirections?: number }) | undefined
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const signal = extra?.signal ?? undefined
    if (signal?.aborted) return Promise.reject(aborted())
    if (extra?.body !== undefined && extra.body !== null && typeof extra.body !== 'string') return Promise.reject(new TypeError('Only a text request body can be sent.'))
    const id = crypto.randomUUID()

    return new Promise<Response>((resolve, reject) => {
      let body: ReadableStreamDefaultController<Uint8Array> | undefined
      let over = false
      const cancel = (): void => { void invoke('http_cancel', { id })?.catch(() => undefined) }
      const finish = (): void => {
        over = true
        signal?.removeEventListener('abort', onAbort)
      }
      const fail = (error: unknown): void => {
        if (over) return
        finish()
        if (body) body.error(error)
        else reject(error)
      }
      const onAbort = (): void => {
        cancel()
        fail(aborted())
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      const channel = new Channel<HttpEvent>()
      channel.onmessage = (event) => {
        if (over) return
        if (event.type === 'head') {
          try {
            const empty = event.status === 204 || event.status === 205 || event.status === 304
            const stream = new ReadableStream<Uint8Array>({
              start: (controller) => { body = controller },
              cancel: () => { finish(); cancel() },
            })
            const response = new Response(empty ? null : stream, { status: event.status, statusText: event.statusText, headers: event.headers })
            Object.defineProperty(response, 'url', { value: event.url })
            resolve(response)
          } catch (error) {
            // A reply a Response cannot hold (an out-of-range status) fails the call rather than leaving it waiting.
            body = undefined
            cancel()
            fail(error)
          }
        } else if (event.type === 'chunk') body?.enqueue(decodeBase64(event.data))
        else if (event.type === 'end') {
          finish()
          body?.close()
        } else fail(new Error(event.message))
      }

      let headers: [string, string][]
      try { headers = [...new Headers(extra?.headers).entries()] } catch { fail(new Error(UNSENDABLE)); return }
      const request = {
        id,
        url,
        method: extra?.method ?? 'GET',
        headers,
        body: (extra?.body as string | undefined) ?? null,
        followRedirects: extra?.redirect !== 'manual' && extra?.maxRedirections !== 0,
        modelEndpoint: options.modelEndpoint === true,
      }
      invoke('http_request', { request, onEvent: channel }).catch((error) => {
        // The host reports a failure after the response began through the channel; this one came before it.
        fail(typeof error !== 'string' ? error : declinedError(error, false) ?? hostError(error))
      })
    })
  }
}
