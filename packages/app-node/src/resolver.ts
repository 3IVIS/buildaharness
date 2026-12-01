import { lookup } from 'node:dns/promises'
import type { AddressResolver } from '@buildaharness/runtime'

/** Resolves a host name to all its addresses with the operating system's resolver. */
export function nodeResolver(): AddressResolver {
  return async (hostname) => (await lookup(hostname, { all: true })).map((record) => record.address)
}
