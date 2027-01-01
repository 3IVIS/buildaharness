/** The guarded fetch loop: redirects checked hop by hop, size, type and time bounded, web pages read as text. */
import { assertPublicHttpUrl, PrivateNetworkTargetError, type DnsResolver } from './web-address'
import { htmlToMarkdown, looksLikeHtml } from './web-html'

/** Thrown when the body's content type (header and sniffed bytes) is not allowed. */
export class UnsupportedContentTypeError extends Error {
  constructor(public readonly requestedUrl: string, public readonly detail: string) {
    super(`Refusing to return body of "${requestedUrl}": ${detail}`)
    this.name = 'UnsupportedContentTypeError'
  }
}

/** The site answered with an HTTP 5xx: a server fault, not page content. A 4xx page is content. */
export class UpstreamServerError extends Error {
  constructor(public readonly status: number, public readonly requestedUrl: string, public readonly excerpt: string) {
    super(`HTTP ${status} from ${requestedUrl}: ${excerpt}`)
    this.name = 'UpstreamServerError'
  }
}

export const MAX_REDIRECTS = 5

// Real pages routinely run tens-to-hundreds of KB of raw HTML. On the claude-cli backend, a tool
// result this large gets written by the `claude -p` subprocess itself to a temp file, and the model
// falls back to proposing a `sed`/`grep` shell command to page through it — turning a read-only
// "fetch and summarize a page" request into an unexplained shell-command approval prompt. Capping
// the returned text well below that threshold keeps fetch_url a single-step, non-shell-gated tool
// call for the vast majority of real pages.
export const MAX_FETCH_CHARS = 15_000

// The download ceiling is far above the character cap: a web page's head, scripts and menus can take hundreds of KB before
// its own text starts, and the character cap applies to the text, after the markup is gone. At least four times the
// character cap (worst case for non-ASCII UTF-8). It bounds the download when Content-Length is absent or wrong.
const MIN_FETCH_BYTES = 2_000_000

const DEFAULT_TIMEOUT_MS = 10_000

const DEFAULT_USER_AGENT = 'buildaharness-fetch-url/1.0'

const DEFAULT_ALLOWED_CONTENT_TYPES = ['text/*', 'application/json', 'application/xml', 'application/xhtml+xml', 'application/*+json']

function matchesContentTypeAllowlist(contentType: string, allowed: string[]): boolean {
  const [type] = contentType.split(';')
  const normalized = type.trim().toLowerCase()
  return allowed.some((pattern) => {
    if (pattern === normalized) return true
    if (pattern.endsWith('/*')) return normalized.startsWith(pattern.slice(0, -1))
    if (pattern.startsWith('application/*+')) return normalized.endsWith(pattern.slice('application/*'.length))
    return false
  })
}

// Common binary magic numbers — enough to catch a mislabeled binary response (e.g. a server that
// serves a PDF/image with a text/* or missing content-type) without needing a real MIME sniffer.
const BINARY_SIGNATURES: Uint8Array[] = [
  new Uint8Array([0x25, 0x50, 0x44, 0x46]), // %PDF
  new Uint8Array([0x89, 0x50, 0x4e, 0x47]), // PNG
  new Uint8Array([0xff, 0xd8, 0xff]), // JPEG
  new Uint8Array([0x47, 0x49, 0x46, 0x38]), // GIF8
  new Uint8Array([0x50, 0x4b, 0x03, 0x04]), // ZIP (also docx/xlsx/jar)
  new Uint8Array([0x1f, 0x8b]), // gzip
  new Uint8Array([0x7f, 0x45, 0x4c, 0x46]), // ELF
  new Uint8Array([0x4d, 0x5a]), // MZ (Windows PE)
]

function startsWithSignature(bytes: Uint8Array, signature: Uint8Array): boolean {
  if (bytes.length < signature.length) return false
  for (let i = 0; i < signature.length; i++) {
    if (bytes[i] !== signature[i]) return false
  }
  return true
}

/**
 * Sniffs the first bytes of a response body to decide if it's text-like, independent of
 * (and as a check against) whatever the Content-Type header claims — "sniff the first bytes,
 * do not trust the header alone." Flags known binary magic numbers, plus a high ratio of
 * NUL/control bytes outside common whitespace as a generic binary signal.
 */
function looksBinary(bytes: Uint8Array): boolean {
  if (BINARY_SIGNATURES.some((sig) => startsWithSignature(bytes, sig))) return true
  const sample = bytes.subarray(0, Math.min(bytes.length, 512))
  if (sample.length === 0) return false
  let suspicious = 0
  for (const byte of sample) {
    const isCommonWhitespace = byte === 0x09 || byte === 0x0a || byte === 0x0d
    if (!isCommonWhitespace && (byte === 0x00 || byte < 0x08 || (byte >= 0x0e && byte < 0x20))) suspicious++
  }
  return suspicious / sample.length > 0.1
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

function readOrAbort(reader: ReadableStreamDefaultReader<Uint8Array>, signal?: AbortSignal): Promise<Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>> {
  if (!signal) return reader.read()
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(new Error('aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    reader.read().then(
      (r) => { signal.removeEventListener('abort', onAbort); resolve(r) },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e) },
    )
  })
}

async function readCappedBody(response: Response, maxBytes: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const body = response.body
  if (!body) {
    const text = await response.text()
    const bytes = new TextEncoder().encode(text)
    if (bytes.length <= maxBytes) return { bytes, truncated: false }
    return { bytes: bytes.subarray(0, maxBytes), truncated: true }
  }

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  try {
    while (true) {
      // A fetch implementation that ignores the abort signal must not be able to stall the read.
      if (signal?.aborted) throw new Error('aborted')
      const { done, value } = await readOrAbort(reader, signal)
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        const allowed = maxBytes - (total - value.byteLength)
        if (allowed > 0) chunks.push(value.subarray(0, allowed))
        truncated = true
        break
      }
      chunks.push(value)
    }
  } finally {
    // Cancel on truncation AND on an abort/error thrown mid-read, so the connection is released.
    if (truncated) await reader.cancel().catch(() => {})
    else void reader.cancel().catch(() => {})
  }
  return { bytes: concatUint8Arrays(chunks), truncated }
}

function truncateFetchedText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[... truncated at ${maxChars} characters; the page is longer than shown here ...]`
}

export interface FetchTextSafelyOptions {
  url: string
  /** Name resolution for the address check, from the host. */
  resolve: DnsResolver
  /**
   * The transport; the platform's fetch when absent. The check and the platform's own connection resolve the name
   * separately, so a Node host passes createPinnedFetch to close that gap.
   */
  fetch?: typeof fetch
  userAgent?: string
  maxBytes?: number
  maxChars?: number
  maxRedirects?: number
  allowedContentTypes?: string[]
  /** Bounds the headers and the body of each hop together. */
  timeoutMs?: number
  signal?: AbortSignal
}

export interface FetchTextSafelyResult {
  text: string
  finalUrl: string
  status: number
  /** True if either the streamed byte cap or the character cap truncated the text. */
  truncated: boolean
}

/**
 * Fetches `options.url`, following redirects by hand so every hop gets its own assertPublicHttpUrl check: a public URL
 * that redirects to a private target is refused. Sends a User-Agent and nothing else, so it can run on a caller's behalf.
 */
export async function fetchTextSafely(options: FetchTextSafelyOptions): Promise<FetchTextSafelyResult> {
  const transport: typeof fetch = options.fetch ?? ((...args) => fetch(...args))
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS
  const maxChars = options.maxChars ?? MAX_FETCH_CHARS
  const maxBytes = options.maxBytes ?? Math.max(MIN_FETCH_BYTES, 4 * maxChars)
  const allowedContentTypes = options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  let currentUrl = options.url
  for (let redirect = 0; redirect <= maxRedirects; redirect++) {
    await assertPublicHttpUrl(currentUrl, options.resolve)
    options.signal?.throwIfAborted()

    // One timer covers the headers AND the body read: a server that sends headers and then drips
    // (or stalls) the body would otherwise hold this call open forever.
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
    const onCallerAbort = (): void => controller.abort()
    options.signal?.addEventListener('abort', onCallerAbort, { once: true })
    let response: Response
    let bytes: Uint8Array
    let byteTruncated: boolean
    try {
      response = await transport(currentUrl, {
        redirect: 'manual',
        // A fetch made from native code (as Tauri's HTTP plugin is) can ignore `redirect: 'manual'` and follow up to
        // five redirects itself in Rust, which would skip the per-hop check. Its own switch
        // for "do not follow" is `maxRedirections: 0`; every other fetch ignores the extra property.
        maxRedirections: 0,
        signal: controller.signal,
        headers: { 'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT },
      } as RequestInit)

      if (response.type === 'opaqueredirect') {
        throw new PrivateNetworkTargetError(currentUrl, 'it redirects, and the target cannot be checked here')
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        // The redirect body is never read; release the connection.
        await response.body?.cancel().catch(() => {})
        if (!location) throw new Error(`Redirect response from "${currentUrl}" had no Location header`)
        currentUrl = new URL(location, currentUrl).toString()
        continue
      }

      ;({ bytes, truncated: byteTruncated } = await readCappedBody(response, maxBytes, controller.signal))
    } catch (err) {
      if (timedOut) throw new Error(`Timed out fetching "${currentUrl}" after ${timeoutMs}ms`)
      throw err
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onCallerAbort)
    }
    const headerContentType = response.headers.get('content-type') ?? ''
    const headerAllowed = headerContentType !== '' && matchesContentTypeAllowlist(headerContentType, allowedContentTypes)
    if (!headerAllowed && looksBinary(bytes)) {
      throw new UnsupportedContentTypeError(
        currentUrl,
        headerContentType ? `content-type "${headerContentType}" is not text/JSON/XML-like and the body looks binary` : 'no content-type header and the body looks binary',
      )
    }

    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    // A web page is HTML, and its first 15,000 characters are mostly the head (scripts, styles); read it as text before the cap is applied.
    const text = /html/i.test(headerContentType) || looksLikeHtml(decoded) ? htmlToMarkdown(decoded) || decoded : decoded
    const finalText = truncateFetchedText(text, maxChars)
    if (response.status >= 500) throw new UpstreamServerError(response.status, options.url, finalText.slice(0, 200).trim())
    return { text: finalText, finalUrl: currentUrl, status: response.status, truncated: byteTruncated || finalText.length !== text.length }
  }
  throw new Error(`Too many redirects while fetching "${options.url}"`)
}
