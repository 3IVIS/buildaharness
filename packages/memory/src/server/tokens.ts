// Access tokens of the server. A token says what kind of caller holds it and whose memory it reaches. Only a hash is kept.
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

export interface TokenGrant {
  /** `host` relays the conversation and does what the person does; `agent` is anything a model drives. */
  kind: 'host' | 'agent'
  /** The users it reaches; '*' (host only) is every user. */
  users: string[] | '*'
  /** An agent token's own agent; requests cannot name another. */
  agentId?: string
}

export interface StoredToken extends TokenGrant {
  hash: string
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export function checkGrant(grant: TokenGrant): void {
  if (grant.users !== '*' && (grant.users.length === 0 || grant.users.some((u) => !u || u === '*'))) throw new Error('a token needs its users')
  if (grant.kind === 'agent' && (grant.users === '*' || grant.users.length !== 1 || !grant.agentId)) {
    throw new Error('an agent token is for one user and one agent')
  }
  if (grant.kind !== 'agent' && grant.kind !== 'host') throw new Error('a token is for a host or an agent')
}

export function issueToken(grant: TokenGrant): { token: string; stored: StoredToken } {
  checkGrant(grant)
  const token = `mem_${randomBytes(32).toString('base64url')}`
  return { token, stored: { ...grant, hash: hashToken(token) } }
}

export function readTokens(path: string): StoredToken[] {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as StoredToken[]) : []
}

export function saveTokens(path: string, tokens: StoredToken[]): void {
  writeFileSync(path, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
}
