// @vitest-environment node
// The Postgres experience store (experience-pg.ts). The tests that need a database run only when DATABASE_URL points at Postgres
// (CI starts one; the tables are made with `IF NOT EXISTS` unless Alembic made them); otherwise they are reported as skipped.
// (Until 2026-12-10 the cross-language tests ran Python's ExperienceStore on the same database; it is deleted, and the
// `expect` values of the case file are the last thing it gave.)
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
const REPO = resolve(__dirname, '../../..')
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
        const want = c.steps.filter((s) => s.op === 'observe' || s.op === 'query').map((s) => s.expect)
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
    // D13 (3), 2026-12-10: the rate is Python's successes / attempts, not the harness's moving average (was 0.65 and 0.755)
    expect(store.getStrategyWeights()['TRACE_EXEC:x']).toBe(1)
    expect(store.getStrategyWeights()['DIRECT_EDIT:x']).toBe(0.5)
    expect((await tableRows(pool)).weight_rows.find((r) => (r as { strategy_type: string }).strategy_type === 'TRACE_EXEC')).toMatchObject({ success_count: 1, attempt_count: 1 })
    expect(store.getClassPriors()).toEqual({ x: 0.3 })
    learnFromJournal(journal, store) // a second run reads the promoted values and moves them again
    await store.flush()
    await store.promoteStrategyWeights()
    expect((await tableRows(pool)).weight_rows.find((r) => (r as { strategy_type: string }).strategy_type === 'TRACE_EXEC')).toMatchObject({ success_count: 2, attempt_count: 2, rate: 1 })
    expect(store.getStrategyWeights()['TRACE_EXEC:x']).toBe(1)
  })

  it('queries one task class straight from the database, beyond the cache limit, newest first, promoted only (Python query_by_type)', async () => {
    const store = await open({ entryLimit: 2 })
    for (const [type, i] of [['build', 1], ['test', 1], ['build', 2], ['build', 3], ['test', 2]] as const) store.addDecomposition({ task_type: type, decomposition: [`${type}${i}`], success_rate: 1 })
    await store.flush()
    expect(await store.queryByType('DECOMPOSITION', { taskClass: 'build' })).toEqual([])
    await store.promoteEntries()
    expect(store.getDecompositions().length).toBe(2) // the cache holds the newest two of any class
    const steps = async (o: { taskClass?: string; limit?: number }) => (await store.queryByType('DECOMPOSITION', o)).map((r) => (r.payload['decomposition'] as string[])[0])
    expect(await steps({ taskClass: 'build' })).toEqual(['build3', 'build2', 'build1'])
    expect(await steps({ taskClass: 'build', limit: 1 })).toEqual(['build3'])
    expect(await steps({ limit: 3 })).toEqual(['test2', 'build3', 'build2'])
    expect(await steps({ taskClass: 'none' })).toEqual([])
    const [row] = await store.queryByType('DECOMPOSITION', { taskClass: 'test', limit: 1 })
    expect(row).toMatchObject({ entryType: 'DECOMPOSITION', taskClass: 'test', failureClass: null })
    expect(row!.runId).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('an empty list of weight keys promotes every row (Python), and the offline evaluation still promotes only what passed', async () => {
    const store = await open()
    store.recordStrategyAttempt('DIRECT_EDIT:a', true)
    store.recordStrategyAttempt('REIMPLEMENT:b', false)
    await store.flush()
    expect(await store.promoteStrategyWeights(['DIRECT_EDIT:a'])).toBe(true)
    expect(store.getStrategyWeights()).toEqual({ 'DIRECT_EDIT:a': 1 })
    await store.promoteStrategyWeights([])
    expect(store.getStrategyWeights()).toEqual({ 'DIRECT_EDIT:a': 1, 'REIMPLEMENT:b': 0 })
    store.recordStrategyAttempt('ESCALATE:c', true)
    expect((await store.runOfflineEvalPipeline(5, 0.5)).map((r) => r.promoted)).toEqual([false]) // nothing passed: the empty list must not promote all
    expect(store.getStrategyWeights()['ESCALATE:c']).toBeUndefined()
  })

  it('a weight set after an attempt is ignored; a weight set alone (a prior) is written as given, with no counts', async () => {
    const store = await open()
    store.setStrategyWeight('TRACE_EXEC:x', 0.5)
    store.recordStrategyAttempt('TRACE_EXEC:x', true)
    store.setStrategyWeight('TRACE_EXEC:x', 0.9)
    store.setStrategyWeight('ESCALATE:x', 0.5)
    await store.flush()
    expect((await tableRows(pool)).weight_rows).toEqual([
      { strategy_type: 'ESCALATE', failure_class: 'x', success_count: 0, attempt_count: 0, rate: 0.5, promoted: false },
      { strategy_type: 'TRACE_EXEC', failure_class: 'x', success_count: 1, attempt_count: 1, rate: 1, promoted: false },
    ])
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
        // a row another process promoted is not seen by a run that already exists until refresh; a NEW run attaching the store refreshes it first
        await pool.query(`INSERT INTO experience_strategy_weights (id, strategy_type, failure_class, rate, promoted) VALUES (gen_random_uuid(), 'DIRECT_EDIT', 'x', 0, true)`)
        expect((await node('empty')).body['locals'].warm_start_result.strategy_weights_loaded).toBe(false)
        expect((await call('POST', '/v1/harness/experience/refresh', { protocol: 1 })).body).toEqual({ status: 'ok', refreshed: true })
        expect((await node('empty')).body['locals'].warm_start_result.strategy_weights_loaded).toBe(true)
        await pool.query(`TRUNCATE experience_strategy_weights`)
        await store.refresh()
        await pool.query(`INSERT INTO experience_strategy_weights (id, strategy_type, failure_class, rate, promoted) VALUES (gen_random_uuid(), 'DIRECT_EDIT', 'x', 0, true)`)
        expect((await node('after')).body['locals'].warm_start_result.strategy_weights_loaded).toBe(true) // a new run: read at attach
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

    it('serves the per-class query: promoted entries only, newest first, validated', async () => {
      const store = await open()
      const { call, done } = await start(store)
      try {
        for (const [t, n] of [['build', 'a'], ['build', 'b'], ['test', 'c']]) store.addDecomposition({ task_type: t!, decomposition: [n!], success_rate: 1 })
        await store.flush()
        const query = (body: Record<string, unknown>) => call('POST', '/v1/harness/experience/query', { protocol: 1, ...body })
        expect((await query({ entry_type: 'DECOMPOSITION', task_class: 'build' })).body).toMatchObject({ status: 'ok', entries: [] })
        await call('POST', '/v1/harness/experience/promote', { protocol: 1, entries: true })
        const got = (await query({ entry_type: 'DECOMPOSITION', task_class: 'build' })).body['entries'] as Record<string, any>[]
        expect(got.map((e) => e['payload'].decomposition[0])).toEqual(['b', 'a'])
        expect(got[0]).toMatchObject({ entry_type: 'DECOMPOSITION', task_class: 'build', failure_class: null })
        expect(((await query({ entry_type: 'DECOMPOSITION', limit: 1 })).body['entries'] as unknown[]).length).toBe(1)
        for (const bad of [{}, { entry_type: 3 }, { entry_type: 'X', task_class: 4 }, { entry_type: 'X', limit: 0 }, { entry_type: 'X', limit: 1.5 }, { entry_type: 'X', surprise: 1 }]) {
          expect((await query(bad)).body['code']).toBe('bad_request')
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
})
