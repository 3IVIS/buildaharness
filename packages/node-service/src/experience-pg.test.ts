// @vitest-environment node
// The Postgres experience store (experience-pg.ts). The tests that need a database run only when DATABASE_URL points at Postgres
// (CI starts one; the tables are made with `IF NOT EXISTS` unless Alembic made them); otherwise they are reported as skipped.
// The cross-language tests also need EXPERIENCE_PYTHON, a Python 3.12 with sqlalchemy and psycopg2 (adapter requirements + psycopg2-binary).
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { journalEntryFor, learnFromJournal } from '@buildaharness/harness'
import { createRegistry } from '../../nodes/src/index'
import { experienceAdmin, openPgExperienceStore, PgExperienceStore, type PgPoolLike } from './experience-pg'
import { clearTables, runCase, tableRows, type Case } from './experience-cases'
import { createNodeService } from './service'
import { readSettings } from './config'

const databaseUrl = process.env.DATABASE_URL ?? ''
const python = process.env.EXPERIENCE_PYTHON ?? ''
const REPO = resolve(__dirname, '../../..')
const RUN_PY = join(REPO, 'scripts/harness-conformance/run_py_experience.py')
const doc = JSON.parse(readFileSync(join(REPO, 'packages/node-service/fixtures/experience-store.cases.json'), 'utf8')) as { cases: (Case & { steps: { op: string; expect?: unknown }[] })[] }

describe('the settings that choose the store', () => {
  it('keeps the file store unless Postgres is asked for, and says so when asked wrongly', () => {
    expect(readSettings({}).experienceStore).toBe('file')
    expect(readSettings({ DATABASE_URL: 'postgresql://x/y' })).toMatchObject({ experienceStore: 'file', databaseUrl: undefined })
    expect(readSettings({ NODE_SERVICE_EXPERIENCE_STORE: 'postgres', DATABASE_URL: 'postgresql+asyncpg://u:p@h/db' })).toMatchObject({ experienceStore: 'postgres', databaseUrl: 'postgresql+asyncpg://u:p@h/db' })
    expect(() => readSettings({ NODE_SERVICE_EXPERIENCE_STORE: 'postgres' })).toThrow(/DATABASE_URL/)
    expect(() => readSettings({ NODE_SERVICE_EXPERIENCE_STORE: 'postgress' })).toThrow(/"file" or "postgres"/)
  })
})

describe('a store whose database fails', () => {
  const broken: PgPoolLike = { query: () => Promise.reject(new Error('connection refused')), end: async () => {} }

  it('is unavailable, reads nothing and drops writes, without throwing (INV-10)', async () => {
    const told: string[] = []
    const store = await openPgExperienceStore({ pool: broken, onError: (m) => told.push(m) })
    expect(store.available).toBe(false)
    expect(told[0]).toMatch(/could not read the database: connection refused/)
    store.setStrategyWeight('DIRECT_EDIT:x', 1)
    store.addDecomposition({ task_type: 't', decomposition: ['a'], success_rate: 1 })
    await store.flush()
    expect(store.getStrategyWeights()).toEqual({})
    expect(store.toJSON().decompositions).toEqual([])
    expect(await store.promoteEntries()).toBe(0)
  })

  it('counts a write that did not land and keeps serving what it has', async () => {
    let failing = false
    const pool: PgPoolLike = {
      query: async (text) => {
        if (failing && /^\s*(INSERT|WITH)/i.test(text)) throw new Error('disk full')
        return { rows: [] }
      },
      end: async () => {},
    }
    const told: string[] = []
    const store = await openPgExperienceStore({ pool, onError: (m) => told.push(m) })
    expect(store.available).toBe(true)
    failing = true
    store.setStrategyWeight('DIRECT_EDIT:x', 1)
    store.setClassPrior('x', 0.5)
    await store.flush()
    expect(store.writeFailures).toBe(2)
    expect(told.every((m) => /did not land: disk full/.test(m))).toBe(true)
    expect(store.available).toBe(true)
  })

  it('ignores a weight or prior that is not a number', async () => {
    const sent: string[] = []
    const store = await openPgExperienceStore({ pool: { query: async (t) => (sent.push(t), { rows: [] }), end: async () => {} } })
    const before = sent.length
    store.setStrategyWeight('A:b', Number.NaN)
    store.setClassPrior('b', Number.POSITIVE_INFINITY)
    await store.flush()
    expect(sent.length).toBe(before)
  })
})

describe.skipIf(!/^postgres(ql)?:\/\//.test(databaseUrl))('on Postgres (DATABASE_URL)', () => {
  let pool: PgPoolLike
  const open = (options = {}) => openPgExperienceStore({ pool, ...options })

  beforeAll(async () => {
    const moduleName = 'pg'
    const { default: pg } = (await import(/* @vite-ignore */ moduleName)) as unknown as { default: { Pool: new (c: { connectionString: string }) => PgPoolLike } }
    pool = new pg.Pool({ connectionString: databaseUrl.replace(/^postgresql\+\w+:/, 'postgresql:') })
    await new PgExperienceStore(pool).ensureSchema()
  })
  afterAll(async () => {
    await pool.end()
  })
  beforeEach(async () => {
    await clearTables(pool)
  })

  describe('the language-neutral cases (fixtures/experience-store.cases.json), as Python gave them', () => {
    for (const c of doc.cases) {
      it(c.name, async () => {
        const want = c.steps.filter((s) => s.op === 'observe').map((s) => s.expect)
        expect(JSON.parse(JSON.stringify(await runCase(pool, c)))).toEqual(want)
      })
    }
  })

  it('does not show a write to a reader, in this process or another, until it is promoted and the reader refreshes', async () => {
    const writer = await open()
    const reader = await open()
    writer.setStrategyWeight('DIRECT_EDIT:x', 0.25)
    writer.setClassPrior('x', 0.3)
    writer.addDecomposition({ task_type: 'build', decomposition: ['a', 'b'], success_rate: 0.9 })
    await writer.flush()
    await writer.refresh()
    await reader.refresh()
    for (const s of [writer, reader]) {
      expect(s.getStrategyWeights()).toEqual({})
      expect(s.getClassPriors()).toEqual({})
      expect(s.getDecompositions()).toEqual([])
    }
    expect(await writer.promoteEntries()).toBe(2)
    expect(await writer.promoteStrategyWeights()).toBe(true)
    expect(writer.getDecompositions()).toEqual([{ task_type: 'build', decomposition: ['a', 'b'], success_rate: 0.9 }])
    expect(writer.getClassPriors()).toEqual({ x: 0.3 })
    expect(reader.getStrategyWeights()).toEqual({})
    await reader.refresh()
    expect(reader.getStrategyWeights()).toEqual({ 'DIRECT_EDIT:x': 0.25 })
    expect(reader.toJSON()).toEqual(writer.toJSON())
  })

  it('keeps a promoted value until a newer candidate is promoted, then reads the newer (priors and evidence by key)', async () => {
    const store = await open()
    const evidence = (successes: number) => ({ attempts: 5, successes, weightedAttempts: 5, weightedSuccesses: successes, lastUsedAt: 1, context: 'c', recent: [true], runIds: ['r'], promoted: true })
    store.setClassPrior('x', 0.1)
    store.setStrategyEvidence('TRACE_EXEC:x', evidence(2))
    await store.promoteEntries()
    expect(store.getClassPriors()).toEqual({ x: 0.1 })
    store.setClassPrior('x', 0.6)
    store.setClassPrior('x', 0.7) // a newer candidate replaces the pending one
    store.setStrategyEvidence('TRACE_EXEC:x', evidence(4))
    await store.flush()
    await store.refresh()
    expect(store.getClassPriors()).toEqual({ x: 0.1 })
    expect(store.getStrategyEvidence()['TRACE_EXEC:x']?.successes).toBe(2)
    const pending = await pool.query(`SELECT count(*)::int AS n FROM experience_entries WHERE promoted = false AND entry_type = 'CLASS_PRIOR'`)
    expect(pending.rows[0]!['n']).toBe(1)
    await store.promoteEntries()
    expect(store.getClassPriors()).toEqual({ x: 0.7 })
    expect(store.getStrategyEvidence()['TRACE_EXEC:x']?.successes).toBe(4)
    const left = await pool.query(`SELECT count(*)::int AS n FROM experience_entries WHERE entry_type IN ('CLASS_PRIOR', 'STRATEGY_EVIDENCE')`)
    expect(left.rows[0]!['n']).toBe(2) // the superseded promoted rows are gone
  })

  it('takes the weight counts from the evidence set for the key, and keeps stored counts when there is none', async () => {
    const store = await open()
    store.setStrategyEvidence('ESCALATE:y', { attempts: 7, successes: 5, weightedAttempts: 7, weightedSuccesses: 5, lastUsedAt: 0, context: '', recent: [], runIds: [], promoted: true })
    store.setStrategyWeight('ESCALATE:y', 0.71)
    await store.flush()
    expect((await tableRows(pool)).weight_rows).toEqual([{ strategy_type: 'ESCALATE', failure_class: 'y', success_count: 5, attempt_count: 7, rate: 0.71, promoted: false }])
    const fresh = await open() // another process: no evidence in memory
    fresh.setStrategyWeight('ESCALATE:y', 0.8)
    await fresh.flush()
    expect((await tableRows(pool)).weight_rows[0]).toMatchObject({ success_count: 5, attempt_count: 7, rate: 0.8 })
  })

  it('derives class priors from promoted FAILURE_PATTERN entries, as Python does, when none was set', async () => {
    for (const c of ['timeout', 'timeout', 'syntax', null]) {
      await pool.query(`INSERT INTO experience_entries (id, entry_type, failure_class, payload, run_id, promoted) VALUES (gen_random_uuid(), 'FAILURE_PATTERN', $1, '{}', gen_random_uuid(), true)`, [c])
    }
    const store = await open()
    expect(store.getClassPriors()).toEqual({ timeout: 0.5, syntax: 0.25, unknown: 0.25 })
  })

  it('the harness journal learning runs against it: candidates land, the next run reads them only once promoted', async () => {
    const store = await open()
    const journal = [journalEntryFor({ step: 1, strategy: 'DIRECT_EDIT', success: false, failureClass: 'x' }), journalEntryFor({ step: 2, strategy: 'TRACE_EXEC', success: true })]
    learnFromJournal(journal, store)
    await store.flush()
    await store.refresh()
    expect(store.writeFailures).toBe(0)
    expect(store.getStrategyWeights()).toEqual({})
    expect((await tableRows(pool)).weight_rows.length).toBe(6) // the class's six strategies start at the prior, TRACE_EXEC moves
    await store.promoteStrategyWeights()
    await store.promoteEntries()
    expect(store.getStrategyWeights()['TRACE_EXEC:x']).toBe(0.65)
    expect(store.getStrategyWeights()['DIRECT_EDIT:x']).toBe(0.5)
    expect(store.getClassPriors()).toEqual({ x: 0.3 })
    learnFromJournal(journal, store) // a second run reads the promoted values and moves them again
    await store.flush()
    await store.promoteStrategyWeights()
    expect(store.getStrategyWeights()['TRACE_EXEC:x']).toBe(0.755)
  })

  describe('the node service with it', () => {
    const SECRET = 'a-secret-for-the-experience-test'
    const start = async (store: PgExperienceStore) => {
      const dir = await mkdtemp(join(tmpdir(), 'exp-pg-'))
      const service = createNodeService({ registry: createRegistry([]), secret: SECRET, dataDir: dir, harness: { experienceStore: store, experienceAdmin: experienceAdmin(store) } })
      const call = async (method: string, path: string, body?: unknown) => {
        const reply = await service.handle(method, path, `Bearer ${SECRET}`, async () => (body === undefined ? '' : JSON.stringify(body)))
        return { status: reply.status, body: JSON.parse(JSON.stringify(reply.body)) as Record<string, any> }
      }
      return { call, done: () => rm(dir, { recursive: true, force: true }) }
    }

    it('serves the promoted rows to experience_store_node, refreshes and promotes on request', async () => {
      const store = await open()
      const { call, done } = await start(store)
      try {
        const node = (run: string) => call('POST', '/v1/harness/node', { protocol: 1, run_id: run, node_type: 'experience_store_node', experience_store: 'shared', flow: {} })
        expect((await node('empty')).body['locals'].warm_start_result).toMatchObject({ loaded: true, strategy_weights_loaded: false })
        // a row another process promoted is not seen until refresh
        await pool.query(`INSERT INTO experience_strategy_weights (id, strategy_type, failure_class, rate, promoted) VALUES (gen_random_uuid(), 'DIRECT_EDIT', 'x', 0, true)`)
        expect((await node('before')).body['locals'].warm_start_result.strategy_weights_loaded).toBe(false)
        expect((await call('POST', '/v1/harness/experience/refresh', { protocol: 1 })).body).toEqual({ status: 'ok', refreshed: true })
        expect((await node('after')).body['locals'].warm_start_result.strategy_weights_loaded).toBe(true)
        // Python's warm_start raises on a store with weights that add up to more than 0 (D8): the service does the same
        store.setStrategyWeight('TRACE_EXEC:x', 0.5)
        await store.flush()
        const promoted = await call('POST', '/v1/harness/experience/promote', { protocol: 1, entries: true, weights: 'all' })
        expect(promoted.body).toMatchObject({ status: 'ok', entries_promoted: 0, weights_promoted: 1 })
        const raised = await node('raises')
        expect([raised.status, raised.body['code']]).toEqual([422, 'node_failed'])
      } finally {
        await done()
      }
    })

    it('runs the offline evaluation on request and validates the request', async () => {
      const store = await open()
      const { call, done } = await start(store)
      try {
        store.setStrategyEvidence('DIRECT_EDIT:x', { attempts: 6, successes: 6, weightedAttempts: 6, weightedSuccesses: 6, lastUsedAt: 0, context: '', recent: [], runIds: [], promoted: true })
        store.setStrategyWeight('DIRECT_EDIT:x', 1)
        store.setStrategyWeight('ESCALATE:x', 1)
        await store.flush()
        const r = await call('POST', '/v1/harness/experience/promote', { protocol: 1, weights: 'pipeline' })
        expect(r.body['weights_promoted']).toBe(1)
        expect(r.body['weights_evaluated']).toEqual([
          { key: 'DIRECT_EDIT:x', rate: 1, sample_size: 6, promoted: true, reason: 'passed' },
          { key: 'ESCALATE:x', rate: 1, sample_size: 0, promoted: false, reason: 'insufficient_sample' },
        ].sort((a, b) => a.key.localeCompare(b.key)))
        expect(store.getStrategyWeights()).toEqual({ 'DIRECT_EDIT:x': 1 })
        for (const bad of [{ weights: 'some' }, { entries: 'yes' }, { entry_type: 'X' }, { min_sample_size: -1 }, { surprise: 1 }]) {
          expect((await call('POST', '/v1/harness/experience/promote', { protocol: 1, ...bad })).body['code']).toBe('bad_request')
        }
      } finally {
        await done()
      }
    })

    it('has no promotion routes with the file store', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'exp-file-'))
      try {
        const service = createNodeService({ registry: createRegistry([]), secret: SECRET, dataDir: dir })
        const reply = await service.handle('POST', '/v1/harness/experience/promote', `Bearer ${SECRET}`, async () => '{"protocol":1}')
        expect(reply.status).toBe(404)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })
  })

  describe.skipIf(!python)('with Python on the same database (EXPERIENCE_PYTHON)', () => {
    const py = (...args: string[]) => execFileSync(python, [RUN_PY, ...args], { env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

    it('Python still gives the expectations the cases hold (the file is current)', () => {
      expect(py('--check').trim()).toBe('ok')
    })

    it('rows Python wrote with its own payload shapes are read by TypeScript', async () => {
      py('--native')
      const store = await open()
      await store.promoteEntries()
      await store.promoteStrategyWeights()
      expect(store.getDecompositions()).toEqual([{ task_type: 'parse', decomposition: ['write the parser'], success_rate: 1 }])
      expect(store.getToolWorkflows()).toEqual([{ tool_id: '', workflow_steps: ['read_file', 'run_tests'], success_rate: 1 }])
      expect(store.getVerificationPlans()).toEqual([{ task_type: 'parse', layers: ['syntax', 'tests'], success_rate: 1 }])
      expect(store.getRecoverySequences()).toEqual([{ failure_class: 'timeout', strategy_sequence: ['TRACE_EXEC'], success_rate: 1 }])
      expect(store.getStrategyWeights()).toEqual({ 'TRACE_EXEC:timeout': 1 })
    })

    it('rows TypeScript wrote are read by Python, and Python writes on top of them', async () => {
      const store = await open()
      store.addDecomposition({ task_type: 'ts', decomposition: ['x', 'y'], success_rate: 1 })
      store.addToolWorkflow({ tool_id: 'ruff', workflow_steps: ['lint'], success_rate: 1 })
      store.addRecoverySequence({ failure_class: 'oom', strategy_sequence: ['REIMPLEMENT'], success_rate: 1 })
      store.setStrategyEvidence('MINIMAL_FIX:oom', { attempts: 3, successes: 2, weightedAttempts: 3, weightedSuccesses: 2, lastUsedAt: 0, context: '', recent: [], runIds: [], promoted: true })
      store.setStrategyWeight('MINIMAL_FIX:oom', 2 / 3)
      await store.promoteEntries()
      await store.promoteStrategyWeights()
      const seen = JSON.parse(py('--read')) as { view: Record<string, unknown>; weight_rows: unknown[] }
      expect(seen.view['decompositions']).toEqual([{ task_type: 'ts', steps: ['x', 'y'] }])
      expect(seen.view['tool_workflows']).toEqual([{ tool_id: 'ruff', steps: ['lint'] }])
      expect(seen.view['recovery_sequences']).toEqual([{ failure_class: 'oom', sequence: ['REIMPLEMENT'] }])
      expect(seen.view['weights']).toEqual({ 'MINIMAL_FIX:oom': 2 / 3 })
      // Python adds an attempt to the row TypeScript wrote: counts continue from the stored 2 of 3
      py('--write', String(doc.cases.findIndex((c) => c.name === 'a new attempt un-promotes its weight row')))
      expect((await tableRows(pool)).weight_rows).toContainEqual({ strategy_type: 'MINIMAL_FIX', failure_class: 'oom', success_count: 2, attempt_count: 3, rate: 2 / 3, promoted: true })
      expect((await tableRows(pool)).weight_rows).toContainEqual({ strategy_type: 'DIRECT_EDIT', failure_class: 'x', success_count: 2, attempt_count: 3, rate: 2 / 3, promoted: false })
    })
  })
})
