// @vitest-environment node
// Runs spec/memory-rest-cases.json against the TypeScript handler (no network: the Hono app's fetch is called directly). The Python router runs
// the same file in adapter/tests/test_memory_rest_cases.py; every case passing on both is the proof of replacement.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createMemoryApp } from './app'
import { FileMemoryStore } from './file-store'
import { createPgMemoryStore, PgMemoryStore } from './pg-store'
import { InMemoryMemoryStore, type MemoryStore } from './store'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { expand, match, runCase, type CaseDriver, type CaseFile } from './rest-cases'

const file = JSON.parse(readFileSync(join(__dirname, '../../../spec/memory-rest-cases.json'), 'utf8')) as CaseFile

/** The test authorizer: `Authorization: Bearer test:<actor>`; alice_org2 is alice in a second org, i.e. another owner key. */
const OWNERS: Record<string, string> = { alice: 'org1:alice', bob: 'org1:bob', alice_org2: 'org2:alice' }

export function testDriver(makeStore: () => MemoryStore | Promise<MemoryStore>): CaseDriver {
  return {
    async start(env) {
      const store = await makeStore()
      const app = createMemoryApp({
        store,
        env,
        authorize: (request) => {
          const token = /^Bearer test:(\w+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
          return token && OWNERS[token] ? { userId: OWNERS[token] } : null
        },
      })
      return {
        async send(actor, req) {
          const url = new URL(`http://memory.test${req.path}`)
          for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, String(v))
          const headers: Record<string, string> = {}
          if (actor === 'invalid_token') headers.authorization = 'Bearer garbage'
          else if (actor) headers.authorization = `Bearer test:${actor}`
          let body: string | undefined
          if (req.rawBody !== undefined) body = req.rawBody
          else if (req.body !== undefined) body = JSON.stringify(req.body)
          if (body !== undefined) headers['content-type'] = 'application/json'
          const res = await app.fetch(new Request(url, { method: req.method, headers, body }))
          const text = await res.text()
          let json: unknown
          try { json = JSON.parse(text) } catch { json = undefined }
          return { status: res.status, json, text }
        },
        close: () => store.close?.() ?? Promise.resolve(),
      }
    },
  }
}

describe('the case file', () => {
  it('is well formed', () => {
    const ids = file.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(file.version).toBe(1)
    expect(new Set(file.cases.flatMap((c) => c.routes))).toEqual(new Set(file.routes))
  })
})

describe('the runner', () => {
  it('reports a wrong status, a wrong body and an unexpected key (it is not a rubber stamp)', async () => {
    const wrong = { id: 'wrong', routes: [], steps: [
      { as: 'alice', method: 'GET', path: '/memory/status', expect: { status: 404 } },
    ] }
    expect((await runCase(wrong, testDriver(() => new InMemoryMemoryStore()))).join('\n')).toContain('status 200 not in [404]')
    const extra = { id: 'extra', routes: [], steps: [
      { as: 'alice', method: 'GET', path: '/memory/status', expect: { status: 200, body: { off: false } } },
    ] }
    const out = (await runCase(extra, testDriver(() => new InMemoryMemoryStore()))).join('\n')
    expect(out).toContain('$.write_gate: unexpected key')
  })
  it('expands $text, $repeat and saved values', () => {
    expect(expand({ $text: { prefix: 'A', fill: 'b', length: 4 } }, {})).toBe('Abbb')
    expect(expand([{ $repeat: { n: 2, item: { t: 'f{i}' } } }], {})).toEqual([{ t: 'f0' }, { t: 'f1' }])
    expect(expand('/x/{{seq}}/undo', { seq: 7 })).toBe('/x/7/undo')
    expect(match({ $subset: { a: '$int' } }, { a: 1, b: 2 })).toEqual([])
    expect(match({ $oneOf: [1, 2] }, 3)).not.toEqual([])
  })
})

describe('REST cases on the in-memory store', () => {
  for (const c of file.cases) {
    it(c.id, async () => {
      expect(await runCase(c, testDriver(() => new InMemoryMemoryStore()))).toEqual([])
    })
  }
})

describe('REST cases on the file store', () => {
  const dirs: string[] = []
  const driver = testDriver(() => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-service-'))
    dirs.push(dir)
    return new FileMemoryStore(dir)
  })
  for (const c of file.cases) {
    it(c.id, async () => {
      expect(await runCase(c, driver)).toEqual([])
    })
  }
  it('cleans up', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
})

// The same cases on real Postgres: runs only when DATABASE_URL points at Postgres (CI starts one; docs in the README), otherwise reported as skipped.
// The tables are emptied before each case (the case file uses fixed owner names), and the case "concurrent_writers_do_not_lose_updates" then races
// real database transactions.
const databaseUrl = process.env.DATABASE_URL ?? ''
describe.skipIf(!/^postgres(ql)?:\/\//.test(databaseUrl))('REST cases on Postgres (DATABASE_URL)', () => {
  const driver = testDriver(async () => {
    const store = (await createPgMemoryStore({ connectionString: databaseUrl })) as PgMemoryStore
    await store.ensureSchema()
    for (const table of ['agent_memory_facts', 'agent_memory_audit', 'agent_memory_state']) {
      await (store as unknown as { pool: { query(sql: string): Promise<unknown> } }).pool.query(`DELETE FROM ${table}`)
    }
    return store
  })
  for (const c of file.cases) {
    it(c.id, async () => {
      expect(await runCase(c, driver)).toEqual([])
    })
  }
})
