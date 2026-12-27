// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GOOGLE_OAUTH_ENDPOINTS, MICROSOFT_OAUTH_ENDPOINTS } from './mail-contract.js'

// The desktop app signs in from Rust (it keeps the token out of the page), the web app from TypeScript. The two tables of
// consent addresses, token addresses, scopes and consent parameters are written twice; this holds them together.
const rust = readFileSync(new URL('../../desktop/src-tauri/src/mail_net.rs', import.meta.url), 'utf8')

const block = (provider: 'Gmail' | 'Graph'): string => {
  const found = new RegExp(`Provider::${provider} => Endpoints \\{([\\s\\S]*?)\\n    \\},`).exec(rust)
  if (!found) throw new Error(`mail_net.rs no longer lists ${provider}`)
  return found[1]
}
const text = (body: string, field: string): string | undefined => new RegExp(`\\b${field}: "([^"]*)"`).exec(body)?.[1]
const extra = (body: string): Record<string, string> => Object.fromEntries([...body.matchAll(/\("([a-z_]+)", "([^"]*)"\)/g)].map((m) => [m[1], m[2]]))

describe.each([
  ['Gmail', GOOGLE_OAUTH_ENDPOINTS],
  ['Graph', MICROSOFT_OAUTH_ENDPOINTS],
] as const)('%s sign-in is the same in Rust and TypeScript', (provider, ts) => {
  it('asks the same addresses for the same access', () => {
    const body = block(provider)
    expect(text(body, 'authorize')).toBe(ts.authorizationEndpoint)
    expect(text(body, 'token')).toBe(ts.tokenEndpoint)
    expect(text(body, 'scopes')).toBe(ts.scopes.join(' '))
    expect(extra(body)).toEqual(ts.extraAuthParams)
  })
})
