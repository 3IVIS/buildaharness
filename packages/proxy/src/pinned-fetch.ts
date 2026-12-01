// Node only (imported by server.ts): connections go to the address that passed the check. The Worker
// build cannot hook the socket's name lookup, so there the check and the connection resolve separately.
import { lookup as dnsLookup } from 'node:dns/promises'
import * as nodeHttp from 'node:http'
import * as https from 'node:https'
import { pipeline, Readable } from 'node:stream'
import * as zlib from 'node:zlib'
import { isPrivateAddress, PrivateNetworkTargetError, type DnsResolver } from './web-fetch-core'

const systemResolver: DnsResolver = async (hostname) => (await dnsLookup(hostname, { all: true })).map((r) => r.address)

/**
 * A fetch for Node that connects only to an address that passed the check: the socket's name lookup
 * resolves, checks and hands over the same answer. One request per call, redirects are not followed.
 */
export function createPinnedFetch(options: { resolve?: DnsResolver; isBlocked?: (address: string) => boolean } = {}): typeof fetch {
  const resolve = options.resolve ?? systemResolver
  const isBlocked = options.isBlocked ?? isPrivateAddress
  return async (input, init = {}) => {
    const url = new URL(String(input))
    const http = url.protocol === 'https:' ? https : nodeHttp

    const lookup = (hostname: string, lookupOptions: { all?: boolean }, callback: (...args: unknown[]) => void): void => {
      resolve(hostname).then((addresses) => {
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
      const request = http.request(url, { method, headers, agent: false, signal: init.signal ?? undefined, lookup: lookup as never }, (incoming) => {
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
          done(new Response(Readable.toWeb(stream as Readable) as ReadableStream<Uint8Array>, { status, headers: replyHeaders }))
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
