// The authorizer a deployment behind the Python router uses: Python authenticates the caller (JWT, org membership), builds the owner key
// `<org_id>:<user_id>` and forwards the request with a shared secret and the owner key in two headers. The service trusts nothing else and
// must only be reachable from the proxy (loopback or a private network).
import { timingSafeEqual } from 'node:crypto'
import type { MemoryOwner } from './app'

export interface SharedSecretOptions {
  secret: string
  /** Header carrying the secret (default `x-memory-service-key`). */
  secretHeader?: string
  /** Header carrying the owner key (default `x-memory-owner`). */
  ownerHeader?: string
}

export function sharedSecretAuthorizer(options: SharedSecretOptions): (request: Request) => MemoryOwner | null {
  if (!options.secret) throw new Error('sharedSecretAuthorizer needs a non-empty secret')
  const secretHeader = (options.secretHeader ?? 'x-memory-service-key').toLowerCase()
  const ownerHeader = (options.ownerHeader ?? 'x-memory-owner').toLowerCase()
  const expected = Buffer.from(options.secret, 'utf8')
  return (request) => {
    const given = Buffer.from(request.headers.get(secretHeader) ?? '', 'utf8')
    // Compare in constant time, over equal-length buffers.
    const same = given.length === expected.length && timingSafeEqual(given, expected)
    const owner = request.headers.get(ownerHeader)
    return same && owner ? { userId: owner } : null
  }
}
