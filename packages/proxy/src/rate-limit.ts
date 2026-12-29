/**
 * In-memory quota + observability primitives for /web/* routes (W4 of
 * the internal plan — the plan's own successor to the W1-W3 SSRF-guard
 * + signed-URL-capability work).
 *
 * Single-instance, fixed-window counters — state lives in module-level Maps, so it is NOT shared
 * across multiple Worker isolates or multiple Node processes behind a load balancer. That matches
 * the plan's own scope note ("Node: an in-memory token-bucket with an optional Redis backend for
 * multi-instance"); the route logic that calls into this module doesn't care which store backs
 * it, so swapping in a Durable Object / KV / Redis-backed store later is a change local to this
 * file.
 */

export interface RateLimitResult {
  allowed: boolean
  retryAfterSeconds: number
  remaining: number
}

interface Window {
  count: number
  windowStart: number
}

/** Upper bound on distinct keys one WindowCounter tracks (memory-exhaustion guard). */
const MAX_TRACKED_KEYS = 50_000

/** Fixed-window counter: at most `limit` cost-units per `windowMs`, keyed by an arbitrary string. */
export class WindowCounter {
  private windows = new Map<string, Window>()

  /** Attempts to consume `cost` units against `key`'s window, creating/rolling the window as needed. */
  consume(key: string, cost: number, limit: number, windowMs: number, now: number = Date.now()): RateLimitResult {
    let w = this.windows.get(key)
    if (!w || now - w.windowStart >= windowMs) {
      if (!w && this.windows.size >= MAX_TRACKED_KEYS) this.prune(now, windowMs)
      w = { count: 0, windowStart: now }
      this.windows.set(key, w)
    }
    const retryAfterSeconds = Math.max(0, Math.ceil((w.windowStart + windowMs - now) / 1000))
    if (w.count + cost > limit) {
      return { allowed: false, retryAfterSeconds, remaining: Math.max(0, limit - w.count) }
    }
    w.count += cost
    return { allowed: true, retryAfterSeconds, remaining: Math.max(0, limit - w.count) }
  }

  /**
   * Read-only check against a cumulative quota without consuming anything — used to preemptively
   * reject a request once a prior call already pushed the running total (e.g. bytes/hour) at or
   * past the ceiling, without needing to know this request's cost in advance.
   */
  peek(key: string, limit: number, windowMs: number, now: number = Date.now()): RateLimitResult {
    const w = this.windows.get(key)
    if (!w || now - w.windowStart >= windowMs) return { allowed: true, retryAfterSeconds: 0, remaining: limit }
    const retryAfterSeconds = Math.max(0, Math.ceil((w.windowStart + windowMs - now) / 1000))
    return { allowed: w.count < limit, retryAfterSeconds, remaining: Math.max(0, limit - w.count) }
  }

  /** Gives back units taken by consume(), for a charge that turned out not to apply (a login attempt that succeeded). */
  refund(key: string, cost: number): void {
    const w = this.windows.get(key)
    if (w) w.count = Math.max(0, w.count - cost)
  }

  /** Current count in `key`'s active window (0 if none, or if the window has rolled over). */
  currentCount(key: string, windowMs: number, now: number = Date.now()): number {
    const w = this.windows.get(key)
    if (!w || now - w.windowStart >= windowMs) return 0
    return w.count
  }

  /** Drops expired windows; if still over the cap (every window live), evicts the oldest entries. Bounds memory under key-spraying. */
  private prune(now: number, windowMs: number): void {
    for (const [k, w] of this.windows) if (now - w.windowStart >= windowMs) this.windows.delete(k)
    // Map iterates in insertion order, so the first keys are the oldest.
    for (const k of this.windows.keys()) {
      if (this.windows.size < MAX_TRACKED_KEYS * 0.9) break
      this.windows.delete(k)
    }
  }

  reset(): void {
    this.windows.clear()
  }
}

/** Tracks in-flight counts per key (e.g. concurrent /web/fetch calls for one JWT `sub`). */
export class ConcurrencyTracker {
  private counts = new Map<string, number>()

  acquire(key: string, max: number): boolean {
    const current = this.counts.get(key) ?? 0
    if (current >= max) return false
    this.counts.set(key, current + 1)
    return true
  }

  release(key: string): void {
    const current = this.counts.get(key) ?? 0
    if (current <= 1) this.counts.delete(key)
    else this.counts.set(key, current - 1)
  }

  reset(): void {
    this.counts.clear()
  }
}

export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS

export const requestCounter = new WindowCounter()
export const byteCounter = new WindowCounter()
export const hostCounter = new WindowCounter()
export const ipRequestCounter = new WindowCounter()
export const braveDailyCounter = new WindowCounter()
export const guardRejectCounter = new WindowCounter()
export const grantCounter = new WindowCounter()
export const authFailCounter = new WindowCounter()
export const fetchConcurrency = new ConcurrencyTracker()

/**
 * Test-only: clears all module-level quota/concurrency/log state. Vitest isolates module state
 * per test *file*, not per `it()` block, and most /web/* suites reuse the same JWT `sub` ('runtime',
 * since /auth/token always signs that subject) across many calls in one file — without a reset
 * between tests, quota state from an earlier test in the file would bleed into a later one.
 */
export function resetWebRateLimitState(): void {
  requestCounter.reset()
  byteCounter.reset()
  hostCounter.reset()
  ipRequestCounter.reset()
  braveDailyCounter.reset()
  guardRejectCounter.reset()
  grantCounter.reset()
  authFailCounter.reset()
  fetchConcurrency.reset()
}

export interface WebRateLimitConfig {
  requestsPerHour: number
  bytesPerHour: number
  maxConcurrentFetches: number
  hostRequestsPerHour: number
  ipRequestsPerHour: number
  braveDailyCeiling: number
  grantRequestsPerHour: number
  guardRejectAlertThreshold: number
}

const DEFAULTS: WebRateLimitConfig = {
  requestsPerHour: 120,
  bytesPerHour: 2_000_000,
  maxConcurrentFetches: 4,
  hostRequestsPerHour: 60,
  ipRequestsPerHour: 30,
  braveDailyCeiling: 2000,
  grantRequestsPerHour: 20,
  guardRejectAlertThreshold: 5,
}

function envInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name] ?? process.env[name]
  const n = raw !== undefined ? Number(raw) : NaN
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function getWebRateLimitConfig(env: Record<string, string | undefined>): WebRateLimitConfig {
  return {
    requestsPerHour: envInt(env, 'WEB_REQUESTS_PER_HOUR', DEFAULTS.requestsPerHour),
    bytesPerHour: envInt(env, 'WEB_BYTES_PER_HOUR', DEFAULTS.bytesPerHour),
    maxConcurrentFetches: envInt(env, 'WEB_MAX_CONCURRENT_FETCHES', DEFAULTS.maxConcurrentFetches),
    hostRequestsPerHour: envInt(env, 'WEB_HOST_REQUESTS_PER_HOUR', DEFAULTS.hostRequestsPerHour),
    ipRequestsPerHour: envInt(env, 'WEB_PER_IP_REQUESTS_PER_HOUR', DEFAULTS.ipRequestsPerHour),
    braveDailyCeiling: envInt(env, 'WEB_BRAVE_DAILY_CEILING', DEFAULTS.braveDailyCeiling),
    grantRequestsPerHour: envInt(env, 'WEB_GRANT_REQUESTS_PER_HOUR', DEFAULTS.grantRequestsPerHour),
    guardRejectAlertThreshold: envInt(env, 'WEB_GUARD_REJECT_ALERT_THRESHOLD', DEFAULTS.guardRejectAlertThreshold),
  }
}

export interface ClientIpOptions {
  /** Trust cf-connecting-ip (only safe when the request really came through Cloudflare, i.e. on the Worker). */
  trustCloudflare?: boolean
  /** Trust x-real-ip / x-forwarded-for (only safe behind a reverse proxy that overwrites them). */
  trustForwarded?: boolean
  /** The TCP peer address, when the runtime exposes one (Node). Used when no trusted header applies. */
  remoteAddress?: string
}

/** The eight 16-bit groups of an IPv6 address, or undefined if the text is not one. */
function ipv6Groups(ip: string): number[] | undefined {
  let text = ip.replace(/^\[|\]$/g, '').split('%')[0]
  const v4 = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (v4) {
    const [a, b, c, d] = v4.slice(2).map(Number)
    text = `${v4[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return undefined
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves[1] ? halves[1].split(':') : []
  const gap = halves.length === 2 ? 8 - head.length - tail.length : 0
  const all = [...head, ...Array<string>(Math.max(0, gap)).fill('0'), ...tail]
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return undefined
  return all.map((g) => parseInt(g, 16))
}

/**
 * The identity a client address is counted (and logged) under. An IPv6 user normally holds a whole /64, so counting full
 * addresses would give one machine an unlimited number of allowances: IPv6 is cut to its /64. An IPv4-mapped address
 * (::ffff:a.b.c.d) is the IPv4 address. Anything else is returned unchanged.
 */
export function clientKey(ip: string): string {
  if (!ip.includes(':')) return ip
  const g = ipv6Groups(ip)
  if (!g) return ip
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64`
}

/**
 * Best-effort client identity (see clientKey). Forwarding headers are client-controlled unless a trusted front end
 * overwrites them, so each is honoured only when the deployment opted in; otherwise the TCP peer
 * address is used, else 'unknown' (never blocks solely for being unknown, but all unknowns share
 * one bucket). x-forwarded-for uses the LAST entry: the one appended by the nearest trusted proxy.
 */
export function clientIp(headers: { get(name: string): string | null }, opts: ClientIpOptions = {}): string {
  return clientKey(clientAddress(headers, opts))
}

function clientAddress(headers: { get(name: string): string | null }, opts: ClientIpOptions): string {
  if (opts.trustCloudflare) {
    const cf = headers.get('cf-connecting-ip')?.trim()
    if (cf) return cf
  }
  if (opts.trustForwarded) {
    const real = headers.get('x-real-ip')?.trim()
    if (real) return real
    const parts = headers.get('x-forwarded-for')?.split(',')
    const last = parts?.[parts.length - 1]?.trim()
    if (last) return last
  }
  return opts.remoteAddress || 'unknown'
}

export interface WebLogEntry {
  ts: string
  sub: string
  route: string
  host?: string
  status: number
  bytes?: number
  guardRejectReason?: string
}

/** Structured, single-line JSON log for a /web/* call — deliberately never includes the query text or request/response body. */
export function logWebRequest(entry: WebLogEntry): void {
  console.log(JSON.stringify(entry))
}

/**
 * Records a guard rejection (SSRF-guard / tag / content-type failure) for `sub` and logs an
 * "alert" line once repeated rejections cross `threshold` within an hour — a cheap signal for
 * "someone is probing the SSRF guard with private-range targets", not itself a block.
 */
export function recordGuardRejection(sub: string, threshold: number, now: number = Date.now()): void {
  const key = `sub:${sub}`
  guardRejectCounter.consume(key, 1, Number.MAX_SAFE_INTEGER, HOUR_MS, now)
  const count = guardRejectCounter.currentCount(key, HOUR_MS, now)
  if (count === threshold) {
    console.warn(JSON.stringify({ ts: new Date(now).toISOString(), alert: 'repeated_guard_rejections', sub, count, windowMs: HOUR_MS }))
  }
}
