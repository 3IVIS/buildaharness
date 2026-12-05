/**
 * A fetch for Node that connects only to an address that passed the check: the socket's name lookup resolves, checks and
 * hands over the same answer. This file imports no Node module (the library also runs in browsers and Workers): the host
 * passes them in.
 */
import { isPrivateAddress, PrivateNetworkTargetError, type DnsResolver } from './web-address'

// Any function: the real node:http, node:zlib and node:stream modules are assignable to these.
type NodeFunction = (...args: never[]) => unknown

/** The parts of Node the pinned transport needs: `node:http`, `node:https`, `node:zlib` and `node:stream`. */
export interface PinnedFetchPlatform {
  http: { request: NodeFunction }
  https: { request: NodeFunction }
  zlib: { createGunzip: NodeFunction; createInflate: NodeFunction; createBrotliDecompress: NodeFunction }
  stream: { pipeline: NodeFunction; Readable: { toWeb: NodeFunction } }
}

export interface PinnedFetchOptions {
  resolve: DnsResolver
  /** Which resolved addresses to refuse; the shared address rules when absent. */
  isBlocked?: (address: string) => boolean
}

interface Incoming {
  statusCode?: number
  rawHeaders: string[]
  resume(): void
}

interface Request {
  setTimeout(ms: number, callback: () => void): void
  on(event: 'error', listener: (error: unknown) => void): void
  end(body?: unknown): void
  destroy(error?: Error): void
}

/** One request per call; redirects are not followed. `platform` may be a loader, for a host that loads Node lazily. */
export function createPinnedFetch(platform: PinnedFetchPlatform | (() => Promise<PinnedFetchPlatform>), options: PinnedFetchOptions): typeof fetch {
  const isBlocked = options.isBlocked ?? isPrivateAddress
  return async (input, init = {}) => {
    const url = new URL(String(input))
    const node = typeof platform === 'function' ? await platform() : platform
    const request_ = (url.protocol === 'https:' ? node.https : node.http).request as unknown as (url: URL, options: object, callback: (incoming: Incoming) => void) => Request
    const zlib = node.zlib as unknown as Record<keyof PinnedFetchPlatform['zlib'], () => unknown>
    const pipeline = node.stream.pipeline as unknown as (from: unknown, to: unknown, done: () => void) => unknown
    const toWeb = (stream: unknown): ReadableStream<Uint8Array> => (node.stream.Readable as unknown as { toWeb(s: unknown): ReadableStream<Uint8Array> }).toWeb(stream)

    const lookup = (hostname: string, lookupOptions: { all?: boolean }, callback: (...args: unknown[]) => void): void => {
      options.resolve(hostname).then((addresses) => {
        const blocked = addresses.find(isBlocked)
        if (blocked !== undefined) return callback(new PrivateNetworkTargetError(url.href, `"${hostname}" resolves to private/loopback/link-local address "${blocked}"`))
        if (addresses.length === 0) return callback(new Error(`could not resolve "${hostname}"`))
        const records = addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
        if (lookupOptions.all) callback(null, records)
        else callback(null, records[0].address, records[0].family)
      }, (error) => callback(error))
    }

    const method = (init.method ?? 'GET').toUpperCase()
    const body = init.body as string | Uint8Array | undefined | null
    const headers: Record<string, string> = { accept: '*/*', 'accept-encoding': 'gzip, deflate, br', 'user-agent': 'node' }
    new Headers(init.headers).forEach((value, name) => { headers[name] = value })
    if (body != null) {
      headers['content-type'] ??= 'text/plain;charset=UTF-8'
      headers['content-length'] = String(typeof body === 'string' ? new TextEncoder().encode(body).length : body.length)
    }

    return new Promise<Response>((done, fail) => {
      // agent: false, so a connection opened elsewhere in the process (and never checked) is not reused.
      const request = request_(url, { method, headers, agent: false, signal: init.signal ?? undefined, lookup }, (incoming) => {
        try {
          const status = incoming.statusCode ?? 0
          const replyHeaders = new Headers()
          for (let i = 0; i < incoming.rawHeaders.length; i += 2) replyHeaders.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1])
          if (method === 'HEAD' || status === 204 || status === 205 || status === 304) {
            incoming.resume()
            return done(new Response(null, { status, headers: replyHeaders }))
          }
          const encoding = (replyHeaders.get('content-encoding') ?? '').trim().toLowerCase()
          const decoder = encoding === 'gzip' || encoding === 'x-gzip' ? zlib.createGunzip() : encoding === 'deflate' ? zlib.createInflate() : encoding === 'br' ? zlib.createBrotliDecompress() : undefined
          const stream = decoder ? pipeline(incoming, decoder, () => {}) : incoming
          done(new Response(toWeb(stream), { status, headers: replyHeaders }))
        } catch (error) {
          request.destroy()
          fail(error)
        }
      })
      request.setTimeout(300_000, () => request.destroy(new Error(`Timed out fetching "${url.href}"`)))
      request.on('error', fail)
      request.end(body ?? undefined)
    })
  }
}
