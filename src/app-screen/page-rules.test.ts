// The written list of what the shared-app page may do. A change to it has to change this test too.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pagePolicy } from './page-rules'
import { BOX_POLICY } from './box/box-rules'

const rules = (policy: string): Record<string, string> =>
  Object.fromEntries(policy.split(';').map((part) => { const [name, ...values] = part.trim().split(' '); return [name!, values.join(' ')] }))

describe('what the shared-app page may do', () => {
  it('connects to the two providers and nowhere else, and runs only its own scripts', () => {
    expect(rules(pagePolicy('HASH'))).toEqual({
      'default-src': "'none'",
      'script-src': "'self' blob: 'sha256-HASH'",
      'worker-src': 'blob:',
      'connect-src': 'https://openrouter.ai https://api.deepseek.com',
      'style-src': "'self' 'unsafe-inline'",
      'img-src': "'self' data:",
      'base-uri': "'none'",
      'form-action': "'none'",
      'object-src': "'none'",
    })
  })

  it('gives the box no network at all', () => {
    expect(rules(BOX_POLICY)).toEqual({ 'default-src': "'none'", 'script-src': "'unsafe-inline' blob:", 'worker-src': 'blob:', 'connect-src': "'none'" })
  })

  it('asks the key check of the same two providers', () => {
    const source = readFileSync(join(__dirname, 'key-limit.ts'), 'utf8')
    const origins = [...source.matchAll(/'(https:\/\/[^/']+)/g)].map((m) => m[1])
    expect([...new Set(origins)].sort()).toEqual(rules(pagePolicy('x'))['connect-src']!.split(' ').sort())
  })
})
