// Node only (imported by server.ts): connections go to the address that passed the check. The Worker
// build cannot hook the socket's name lookup, so there the check and the connection resolve separately.
import * as http from 'node:http'
import * as https from 'node:https'
import * as stream from 'node:stream'
import * as zlib from 'node:zlib'
import { createPinnedFetch as createSharedPinnedFetch, type PinnedFetchOptions } from '@buildaharness/runtime/web'
import { systemResolver } from './dns'

export function createPinnedFetch(options: Partial<PinnedFetchOptions> = {}): typeof fetch {
  return createSharedPinnedFetch({ http, https, zlib, stream }, { ...options, resolve: options.resolve ?? systemResolver })
}
