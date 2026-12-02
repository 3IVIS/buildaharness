// Pins the behaviour of the command registry, first-run flow, provider setup and terms notice as they were before
// they moved into shared parts (queue item 21). The snapshots were written from the old code; they must not change.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatCommandHelp } from '@buildaharness/app-node'
import { CLI_COMMANDS, COMMAND_REGISTRY, commandKey, dispatchKeysFor } from './commands.js'
import { maybeRunFirstRunSetup, type FirstRunDeps } from './first-run.js'
import { PROVIDER_SETUP, checkApiKeyFormat, cleanApiKey, testApiKey, type KeyedBackend, type KeyTestResult } from './provider-setup.js'
import { hasAcceptedTerms, maybeShowTermsNotice } from './terms-notice.js'
import { TERMS_VERSION } from './terms-text.js'

describe('command table pins', () => {
  it('help text', () => expect(formatCommandHelp(CLI_COMMANDS)).toMatchSnapshot())
  it('dispatch keys per surface', () => {
    expect({ cli: dispatchKeysFor('cli'), gui: dispatchKeysFor('gui') }).toMatchSnapshot()
  })
  it('registry rows and keys', () => {
    expect(COMMAND_REGISTRY.map((c) => [c.name, commandKey(c.name), c.surfaces, c.reason ?? null, c.aliases ?? null])).toMatchSnapshot()
  })
})

const KEYS = ['', ' ', 'a b', 'short', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz', 'sk-or-v1-abcdefghijklmnopqrstuvwxyz', 'sk-proj-abcdefghijklmnopqrstuvwxyz', 'sk-ant-x', 'sk-', 'xx-abcdefghijklmnopqrstuvwxyz']

describe('provider setup pins', () => {
  it('catalogue', () => expect(PROVIDER_SETUP).toMatchSnapshot())
  it('key format messages for every backend and key', () => {
    const out: Record<string, Record<string, string | null>> = {}
    for (const p of PROVIDER_SETUP) {
      out[p.backend] = {}
      for (const k of KEYS) out[p.backend]![JSON.stringify(k)] = checkApiKeyFormat(p.backend, k)
    }
    expect(out).toMatchSnapshot()
  })
  it('cleaning', () => expect(['  "k"\n', "'k'", '`k`', ' ""k"" ', 'k'].map(cleanApiKey)).toMatchSnapshot())
  it('key test requests and outcomes', async () => {
    const out: unknown[] = []
    for (const p of PROVIDER_SETUP) {
      for (const status of [200, 401, 403, 500, 'throw'] as const) {
        const calls: [string, RequestInit][] = []
        const f = (async (url: string, init: RequestInit) => {
          calls.push([url, { method: init.method, headers: init.headers }])
          if (status === 'throw') throw new TypeError('x')
          return new Response('{}', { status })
        }) as unknown as typeof fetch
        out.push([p.backend, status, await testApiKey(p.backend, 'KEY', f), calls])
      }
    }
    expect(out).toMatchSnapshot()
  })
})

async function runFlow(answers: string[], opts: { testKey?: (b: KeyedBackend, k: string) => Promise<KeyTestResult>; persisted?: Partial<FirstRunDeps['persisted']>; overridden?: string[]; interactive?: boolean } = {}) {
  const events: string[] = []
  const saved: unknown[] = []
  let i = 0
  const deps: FirstRunDeps = {
    configStore: { load: async () => ({}), save: async (p) => { saved.push(p) } },
    persisted: opts.persisted ?? {},
    overriddenKeys: new Set((opts.overridden ?? []) as never),
    isInteractive: opts.interactive ?? true,
    ask: async (q) => { events.push(`ASK ${q}`); return answers[i++] ?? '' },
    log: (l) => events.push(`LOG ${l}`),
    ...(opts.testKey ? { testKey: opts.testKey } : {}),
  }
  const result = await maybeRunFirstRunSetup(deps)
  return { events, saved, result }
}

const OR = 'sk-or-v1-abcdefghijklmnopqrstuvwxyz0123'
const ANT = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz'

describe('first-run pins', () => {
  it('skips: persisted, pinned, non-interactive', async () => {
    expect(await runFlow([], { persisted: { llmBackend: 'openai' } })).toMatchSnapshot()
    expect(await runFlow([], { persisted: { authToken: 't' } })).toMatchSnapshot()
    expect(await runFlow([], { overridden: ['proxyUrl'] })).toMatchSnapshot()
    expect(await runFlow([], { interactive: false })).toMatchSnapshot()
  })
  it('skip choice and bad choices', async () => {
    expect(await runFlow([''])).toMatchSnapshot()
    expect(await runFlow(['9'])).toMatchSnapshot()
    expect(await runFlow(['abc'])).toMatchSnapshot()
  })
  it('every provider saves a good key', async () => {
    for (let n = 1; n <= PROVIDER_SETUP.length; n++) {
      const p = PROVIDER_SETUP[n - 1]!
      const key = p.backend === 'anthropic' ? ANT : p.backend === 'openrouter' ? OR : 'sk-proj-abcdefghijklmnopqrstuvwxyz'
      expect(await runFlow([String(n), `"${key}"`])).toMatchSnapshot()
    }
  })
  it('skips at the key prompt', async () => expect(await runFlow(['1', ''])).toMatchSnapshot())
  it('format failures then three attempts exhausted', async () => expect(await runFlow(['2', 'bad', OR, 'x y'])).toMatchSnapshot())
  it('format failure then success', async () => expect(await runFlow(['2', OR, ANT])).toMatchSnapshot())
  it('key test invalid, unverified, valid', async () => {
    const seq: KeyTestResult[] = [{ status: 'invalid', message: 'nope' }, { status: 'unverified', message: 'maybe' }]
    let n = 0
    expect(await runFlow(['1', OR, OR], { testKey: async () => seq[n++]! })).toMatchSnapshot()
    expect(await runFlow(['1', OR], { testKey: async () => ({ status: 'valid' }) })).toMatchSnapshot()
    expect(await runFlow(['1', OR, OR, OR], { testKey: async () => ({ status: 'invalid', message: 'bad' }) })).toMatchSnapshot()
  })
})

describe('terms notice pins', () => {
  const fresh = (): string => mkdtempSync(join(tmpdir(), 'pin-terms-'))
  it('shows, records, and does not repeat', async () => {
    const dataDir = fresh()
    const events: string[] = []
    const deps = { isInteractive: true, dataDir, log: (l: string) => events.push(`LOG ${l}`), ask: async (q: string) => { events.push(`ASK ${q}`); return '' }, now: () => new Date('2026-11-01T00:00:00Z') }
    const first = await maybeShowTermsNotice(deps)
    const file = readFileSync(join(dataDir, 'terms-accepted.json'), 'utf8')
    const second = await maybeShowTermsNotice(deps)
    expect({ first, second, file, events, accepted: hasAcceptedTerms(dataDir) }).toMatchSnapshot()
  })
  it('older, garbled and missing records ask again; non-interactive never', async () => {
    const dataDir = fresh()
    writeFileSync(join(dataDir, 'terms-accepted.json'), JSON.stringify({ version: '2020-01-01' }))
    const out = [hasAcceptedTerms(dataDir)]
    writeFileSync(join(dataDir, 'terms-accepted.json'), 'garbage')
    out.push(hasAcceptedTerms(dataDir))
    writeFileSync(join(dataDir, 'terms-accepted.json'), JSON.stringify({ version: TERMS_VERSION }))
    out.push(hasAcceptedTerms(dataDir))
    out.push(hasAcceptedTerms(fresh()))
    out.push(await maybeShowTermsNotice({ isInteractive: false, dataDir: fresh(), log: () => {}, ask: async () => '' }))
    expect(out).toEqual([false, false, true, false, false])
  })
})
