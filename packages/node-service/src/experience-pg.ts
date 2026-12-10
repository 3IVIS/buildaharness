// The shared experience store of the harness nodes on Postgres, over the tables Alembic migrations 0011 and 0012 already create
// (experience_entries, experience_strategy_weights): the same rows Python's `ExperienceStore` (deleted 2026-12-10)
// read and wrote, so a database filled by the old Python side is read here. No new migration; the schema stays under Alembic.
//
// The harness's `ExperienceStore` interface is synchronous, a database is not. So the store keeps a read-only cache of what is
// PROMOTED (loaded by `refresh()`) and sends writes to the database one after the other in the background (`flush()` waits for them).
// That is also the promotion boundary of migration 0012 (ADR-002, guarantee 8): a write lands as an unpromoted candidate and is NOT
// visible to reads, in this process or any other, until `promoteEntries` / `promoteStrategyWeights` / `runOfflineEvalPipeline` says so
// and the cache is refreshed. Learning never alters the run that does it. A failed database call never reaches the run: reads come from
// the cache, a failed write is counted and reported through `onError` (Python swallows it the same way: INV-10).
//
// Mapping of the TypeScript store's shapes onto the rows (differences are listed in docs/service-mode-differences.md, ledger D12):
//   strategy weights    one row per (strategy_type, failure_class) of experience_strategy_weights. An attempt told through
//                       `recordStrategyAttempt` is Python's `upsert_strategy_weight`: counts + 1, rate = successes / attempts (the
//                       weight the harness sets next for that key is then ignored). A bare `setStrategyWeight` (a prior, or the sample
//                       rule's weight) writes `rate` as given, with the counts from the evidence of that key when it was set in this
//                       process, else the stored counts stay
//   decompositions      DECOMPOSITION entries: task_class = task_type, payload {tasks: [{id, description, status}], decomposition, success_rate}
//   tool workflows      TOOL_WORKFLOW entries: payload {tool_id, workflow_steps, success_rate} (Python writes {workflow: [...]})
//   verification plans  VERIFICATION_PLAN entries: task_class = task_type, payload {task_type, layers, success_rate}
//   recovery sequences  RECOVERY_SEQUENCE entries: failure_class, payload {failure_class, strategy_sequence, success_rate, strategy, switch_triggers}
//   class priors        CLASS_PRIOR entries (failure_class, payload {prior}); with none, derived from FAILURE_PATTERN entries as Python does
//   strategy evidence   STRATEGY_EVIDENCE entries (payload {key, evidence}); newest per key wins
// CLASS_PRIOR and STRATEGY_EVIDENCE are types only this store reads; Python never queries them.
import { randomUUID } from 'node:crypto'
import type { ExperienceAdmin } from './harness-api'
import type {
  DecompositionEntry,
  ExperienceStore,
  ExperienceStoreData,
  RecoverySequenceEntry,
  StrategyEvidence,
  ToolWorkflowEntry,
  VerificationPlanEntry,
} from '@buildaharness/harness'

/** The part of a `pg` pool this store uses. */
export interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
  end(): Promise<void>
}

export const ENTRY_TYPES = {
  decomposition: 'DECOMPOSITION',
  toolWorkflow: 'TOOL_WORKFLOW',
  verificationPlan: 'VERIFICATION_PLAN',
  recoverySequence: 'RECOVERY_SEQUENCE',
  failurePattern: 'FAILURE_PATTERN',
  classPrior: 'CLASS_PRIOR',
  strategyEvidence: 'STRATEGY_EVIDENCE',
} as const

const NOW = `(clock_timestamp() AT TIME ZONE 'UTC')`
/** Python's query limit for failure patterns when it derives class priors. */
const FAILURE_PATTERN_LIMIT = 50
export const DEFAULT_ENTRY_LIMIT = 100
/** Python's `query_by_type` default. */
export const DEFAULT_QUERY_LIMIT = 10
const EVIDENCE_LIMIT = 10_000

/** For tests and local runs only: the tables as the migrations 0011 and 0012 leave them (`IF NOT EXISTS`, so a migrated database is untouched). */
export const PG_EXPERIENCE_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS experience_entries (
     id UUID PRIMARY KEY, entry_type VARCHAR NOT NULL, failure_class VARCHAR, task_class VARCHAR, payload JSONB NOT NULL DEFAULT '{}',
     run_id UUID NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, promoted BOOLEAN NOT NULL DEFAULT false)`,
  `CREATE INDEX IF NOT EXISTS ix_experience_entries_entry_type ON experience_entries (entry_type)`,
  `CREATE INDEX IF NOT EXISTS ix_experience_entries_task_class ON experience_entries (task_class)`,
  `CREATE INDEX IF NOT EXISTS ix_experience_entries_promoted ON experience_entries (entry_type, promoted)`,
  `CREATE TABLE IF NOT EXISTS experience_strategy_weights (
     id UUID PRIMARY KEY, strategy_type VARCHAR NOT NULL, failure_class VARCHAR NOT NULL, success_count INTEGER NOT NULL DEFAULT 0,
     attempt_count INTEGER NOT NULL DEFAULT 0, rate DOUBLE PRECISION NOT NULL DEFAULT 0.5, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     promoted BOOLEAN NOT NULL DEFAULT false, CONSTRAINT uq_strategy_failure_class UNIQUE (strategy_type, failure_class))`,
  `CREATE INDEX IF NOT EXISTS ix_experience_strategy_weights_failure_class ON experience_strategy_weights (failure_class)`,
]

export interface StrategyWeightSample {
  rate: number
  successCount: number
  attemptCount: number
}

/** One entry as `queryByType` returns it (Python's `ExperienceEntry`; `payload` as stored). */
export interface ExperienceRow {
  id: string
  entryType: string
  failureClass: string | null
  taskClass: string | null
  payload: Record<string, unknown>
  runId: string
  createdAt: string
}

export interface OfflineEvalResult {
  key: string
  candidateRate: number
  sampleSize: number
  promoted: boolean
  reason: 'insufficient_sample' | 'below_min_success_rate' | 'passed'
}

export interface PgExperienceOptions {
  /** Entries of each type read into the cache, newest first (Python's `limit`). Default 100. */
  entryLimit?: number
  /** The run id written to `run_id` (a UUID column) by this process. Default: a fresh UUID per store. */
  runId?: string
  /** Told of every failed database call (a write that did not land, a refresh that did not read). */
  onError?: (message: string) => void
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const splitKey = (key: string): [string, string] => {
  const at = key.indexOf(':')
  return at === -1 ? [key, ''] : [key.slice(0, at), key.slice(at + 1)]
}
const object = (v: unknown): Record<string, unknown> => {
  if (isObject(v)) return v
  if (typeof v === 'string') {
    try {
      const parsed: unknown = JSON.parse(v)
      if (isObject(parsed)) return parsed
    } catch {
      // not JSON: an empty payload
    }
  }
  return {}
}

interface Row {
  failure_class: string | null
  task_class: string | null
  payload: Record<string, unknown>
}

/** One step of a Python-written workflow (`{"workflow": [{...}]}`) as the TypeScript store's string. */
const stepText = (step: unknown): string => {
  if (typeof step === 'string') return step
  if (isObject(step)) for (const k of ['tool', 'tool_id', 'name', 'step']) if (typeof step[k] === 'string') return step[k] as string
  return JSON.stringify(step) ?? ''
}

const decompositionOf = (r: Row): DecompositionEntry => {
  const tasks = Array.isArray(r.payload['tasks']) ? (r.payload['tasks'] as unknown[]) : []
  const steps = strings(r.payload['decomposition'])
  return {
    task_type: r.task_class ?? '',
    decomposition: steps.length || !tasks.length ? steps : tasks.map((t) => (isObject(t) && typeof t['description'] === 'string' ? t['description'] : '')),
    success_rate: num(r.payload['success_rate'], 1),
  }
}
const toolWorkflowOf = (r: Row): ToolWorkflowEntry => {
  const steps = strings(r.payload['workflow_steps'])
  return {
    tool_id: typeof r.payload['tool_id'] === 'string' ? r.payload['tool_id'] : '',
    workflow_steps: steps.length || !Array.isArray(r.payload['workflow']) ? steps : (r.payload['workflow'] as unknown[]).map(stepText),
    success_rate: num(r.payload['success_rate'], 1),
  }
}
const verificationPlanOf = (r: Row): VerificationPlanEntry => ({
  task_type: typeof r.payload['task_type'] === 'string' ? r.payload['task_type'] : (r.task_class ?? ''),
  layers: strings(r.payload['layers']),
  success_rate: num(r.payload['success_rate'], 1),
})
const recoverySequenceOf = (r: Row): RecoverySequenceEntry => {
  const sequence = strings(r.payload['strategy_sequence'])
  const single = typeof r.payload['strategy'] === 'string' && r.payload['strategy'] !== '' ? [r.payload['strategy']] : []
  return {
    failure_class: typeof r.payload['failure_class'] === 'string' ? r.payload['failure_class'] : (r.failure_class ?? ''),
    strategy_sequence: sequence.length ? sequence : single,
    success_rate: num(r.payload['success_rate'], 1),
  }
}

export class PgExperienceStore implements ExperienceStore {
  private weights: Record<string, number> = {}
  private evidence: Record<string, StrategyEvidence> = {}
  private priors: Record<string, number> = {}
  private decompositions: DecompositionEntry[] = []
  private toolWorkflows: ToolWorkflowEntry[] = []
  private verificationPlans: VerificationPlanEntry[] = []
  private recoverySequences: RecoverySequenceEntry[] = []
  private readonly runs = new Map<string, Record<string, unknown>>()
  /** The evidence set in this process, so the weight written next carries its counts. */
  private readonly counts = new Map<string, { successes: number; attempts: number }>()
  /** Keys with an attempt told and not yet followed by their `setStrategyWeight`: that weight is Python's computed rate already. */
  private readonly attempted = new Set<string>()
  private queue: Promise<void> = Promise.resolve()
  private ready = false
  private failedWrites = 0
  private readonly limit: number
  private readonly runId: string
  private readonly onError: (message: string) => void

  constructor(
    private readonly pool: PgPoolLike,
    options: PgExperienceOptions = {},
  ) {
    this.limit = options.entryLimit ?? DEFAULT_ENTRY_LIMIT
    this.runId = options.runId ?? randomUUID()
    this.onError = options.onError ?? (() => {})
  }

  /** Whether the last `refresh()` read the database. Like Python's `available`, false means every read is empty and every write is dropped. */
  get available(): boolean {
    return this.ready
  }

  /** Writes that did not land since the store was made. */
  get writeFailures(): number {
    return this.failedWrites
  }

  /** For tests and local runs only; a migrated database already has the tables. */
  async ensureSchema(): Promise<void> {
    for (const sql of PG_EXPERIENCE_SCHEMA_SQL) await this.pool.query(sql)
  }

  // ── reads: the cache of promoted rows ───────────────────────────────────────

  getStrategyWeights() {
    return { ...this.weights }
  }
  getStrategyEvidence() {
    return { ...this.evidence }
  }
  getClassPriors() {
    return { ...this.priors }
  }
  getDecompositions() {
    return [...this.decompositions]
  }
  getToolWorkflows() {
    return [...this.toolWorkflows]
  }
  getVerificationPlans() {
    return [...this.verificationPlans]
  }
  getRecoverySequences() {
    return [...this.recoverySequences]
  }

  /**
   * Python's `query_by_type(entry_type, task_class, limit)`: the PROMOTED entries of one type, optionally of one task class, newest first,
   * at most `limit` (default 10), read from the database now (not from the cache, which holds the newest `entryLimit` of each type
   * whatever their class). Never throws: an unavailable or failing database gives [].
   */
  async queryByType(entryType: string, options: { taskClass?: string; limit?: number } = {}): Promise<ExperienceRow[]> {
    await this.flush()
    if (!this.ready) return []
    const limit = options.limit ?? DEFAULT_QUERY_LIMIT
    try {
      const params: unknown[] = [entryType]
      let where = 'entry_type = $1 AND promoted = true'
      if (options.taskClass !== undefined) {
        params.push(options.taskClass)
        where += ' AND task_class = $2'
      }
      params.push(limit)
      const { rows } = await this.pool.query(
        `SELECT id, entry_type, failure_class, task_class, payload, run_id, created_at FROM experience_entries WHERE ${where} ORDER BY created_at DESC, id LIMIT $${params.length}`,
        params,
      )
      return rows.map((r) => ({
        id: String(r['id']),
        entryType: String(r['entry_type']),
        failureClass: (r['failure_class'] as string | null) ?? null,
        taskClass: (r['task_class'] as string | null) ?? null,
        payload: object(r['payload']),
        runId: String(r['run_id']),
        createdAt: r['created_at'] instanceof Date ? r['created_at'].toISOString() : String(r['created_at']),
      }))
    } catch (error) {
      this.onError(`experience store: query failed: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  /** Reads the PROMOTED rows into the cache. Never throws: a database that cannot be read leaves the store unavailable (and the old cache in place). */
  async refresh(): Promise<boolean> {
    try {
      const weightRows = (await this.pool.query('SELECT strategy_type, failure_class, rate FROM experience_strategy_weights WHERE promoted = true')).rows
      const byType = async (type: string, limit: number): Promise<Row[]> =>
        (
          await this.pool.query(
            'SELECT failure_class, task_class, payload FROM experience_entries WHERE entry_type = $1 AND promoted = true ORDER BY created_at DESC, id LIMIT $2',
            [type, limit],
          )
        ).rows.map((r) => ({ failure_class: (r['failure_class'] as string | null) ?? null, task_class: (r['task_class'] as string | null) ?? null, payload: object(r['payload']) }))
      const [decompositions, toolWorkflows, verificationPlans, recoverySequences, failurePatterns, classPriors, evidence] = await Promise.all([
        byType(ENTRY_TYPES.decomposition, this.limit),
        byType(ENTRY_TYPES.toolWorkflow, this.limit),
        byType(ENTRY_TYPES.verificationPlan, this.limit),
        byType(ENTRY_TYPES.recoverySequence, this.limit),
        byType(ENTRY_TYPES.failurePattern, FAILURE_PATTERN_LIMIT),
        byType(ENTRY_TYPES.classPrior, EVIDENCE_LIMIT),
        byType(ENTRY_TYPES.strategyEvidence, EVIDENCE_LIMIT),
      ])
      this.weights = Object.fromEntries(weightRows.map((r) => [`${String(r['strategy_type'])}:${String(r['failure_class'])}`, Number(r['rate'])]))
      // newest first from the database; the store's arrays are oldest first, as the in-memory one appends
      this.decompositions = decompositions.map(decompositionOf).reverse()
      this.toolWorkflows = toolWorkflows.map(toolWorkflowOf).reverse()
      this.verificationPlans = verificationPlans.map(verificationPlanOf).reverse()
      this.recoverySequences = recoverySequences.map(recoverySequenceOf).reverse()
      this.priors = {}
      for (const r of [...classPriors].reverse()) if (r.failure_class !== null) this.priors[r.failure_class] = num(r.payload['prior'], 0)
      if (!classPriors.length && failurePatterns.length) {
        // Python's warm_start: the share of each failure class among the recent failure patterns
        const counts: Record<string, number> = {}
        for (const r of failurePatterns) counts[r.failure_class ?? 'unknown'] = (counts[r.failure_class ?? 'unknown'] ?? 0) + 1
        for (const [c, n] of Object.entries(counts)) this.priors[c] = n / failurePatterns.length
      }
      this.evidence = {}
      for (const r of [...evidence].reverse()) {
        const key = r.payload['key']
        if (typeof key === 'string' && isObject(r.payload['evidence'])) this.evidence[key] = r.payload['evidence'] as unknown as StrategyEvidence
      }
      this.ready = true
      return true
    } catch (error) {
      this.ready = false
      this.onError(`experience store: could not read the database: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  // ── writes: unpromoted candidates, sent in the background in order ──────────

  private write(sql: string, params: unknown[]): void {
    if (!this.ready) return // unavailable: a no-op, as Python's
    this.queue = this.queue.then(async () => {
      try {
        await this.pool.query(sql, params)
      } catch (error) {
        this.failedWrites += 1
        this.onError(`experience store: a write did not land: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  }

  /** Resolves when every write made so far has been tried. */
  flush(): Promise<void> {
    return this.queue
  }

  private insertEntry(type: string, failureClass: string | null, taskClass: string | null, payload: Record<string, unknown>): void {
    this.write(
      `INSERT INTO experience_entries (id, entry_type, failure_class, task_class, payload, run_id, created_at, promoted)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, ${NOW}, false)`,
      [randomUUID(), type, failureClass, taskClass, JSON.stringify(payload), this.runId],
    )
  }

  /** Python's `upsert_strategy_weight`: one attempt added to the cumulative counts, rate = successes / attempts, the row is a candidate again. */
  recordStrategyAttempt(key: string, success: boolean): void {
    const [strategy, failureClass] = splitKey(key)
    this.attempted.add(key)
    this.write(
      `INSERT INTO experience_strategy_weights (id, strategy_type, failure_class, success_count, attempt_count, rate, updated_at, promoted)
       VALUES ($1, $2, $3, $4::int, 1, $4::int::float, ${NOW}, false)
       ON CONFLICT (strategy_type, failure_class) DO UPDATE SET
         success_count = experience_strategy_weights.success_count + $4::int,
         attempt_count = experience_strategy_weights.attempt_count + 1,
         rate = (experience_strategy_weights.success_count + $4::int)::float / (experience_strategy_weights.attempt_count + 1),
         updated_at = ${NOW}, promoted = false`,
      [randomUUID(), strategy, failureClass, success ? 1 : 0],
    )
  }

  setStrategyWeight(key: string, weight: number): void {
    if (this.attempted.delete(key)) return // the attempt told just before already set the rate, from the counts
    if (!Number.isFinite(weight)) return
    const [strategy, failureClass] = splitKey(key)
    const known = this.counts.get(key)
    this.write(
      `INSERT INTO experience_strategy_weights (id, strategy_type, failure_class, success_count, attempt_count, rate, updated_at, promoted)
       VALUES ($1, $2, $3, $4, $5, $6, ${NOW}, false)
       ON CONFLICT (strategy_type, failure_class) DO UPDATE SET
         rate = EXCLUDED.rate,
         success_count = CASE WHEN $7::boolean THEN EXCLUDED.success_count ELSE experience_strategy_weights.success_count END,
         attempt_count = CASE WHEN $7::boolean THEN EXCLUDED.attempt_count ELSE experience_strategy_weights.attempt_count END,
         updated_at = ${NOW}, promoted = false`,
      [randomUUID(), strategy, failureClass, known?.successes ?? 0, known?.attempts ?? 0, weight, known !== undefined],
    )
  }

  setStrategyEvidence(key: string, evidence: StrategyEvidence): void {
    this.attempted.delete(key)
    this.counts.set(key, { successes: Math.trunc(evidence.successes), attempts: Math.trunc(evidence.attempts) })
    // the newest candidate of a key replaces the older candidate of that key in one statement
    this.write(
      `WITH replaced AS (DELETE FROM experience_entries WHERE entry_type = $1 AND promoted = false AND payload->>'key' = $2)
       INSERT INTO experience_entries (id, entry_type, failure_class, task_class, payload, run_id, created_at, promoted)
       VALUES ($3, $1, $4, NULL, $5::jsonb, $6, ${NOW}, false)`,
      [ENTRY_TYPES.strategyEvidence, key, randomUUID(), splitKey(key)[1], JSON.stringify({ key, evidence }), this.runId],
    )
  }

  setClassPrior(failureClass: string, prior: number): void {
    if (!Number.isFinite(prior)) return
    this.write(
      `WITH replaced AS (DELETE FROM experience_entries WHERE entry_type = $1 AND promoted = false AND failure_class = $2)
       INSERT INTO experience_entries (id, entry_type, failure_class, task_class, payload, run_id, created_at, promoted)
       VALUES ($3, $1, $2, NULL, $4::jsonb, $5, ${NOW}, false)`,
      [ENTRY_TYPES.classPrior, failureClass, randomUUID(), JSON.stringify({ prior }), this.runId],
    )
  }

  addDecomposition(entry: DecompositionEntry): void {
    this.insertEntry(ENTRY_TYPES.decomposition, null, entry.task_type, {
      tasks: entry.decomposition.map((description, i) => ({ id: `t${i + 1}`, description, status: 'COMPLETE' })),
      decomposition: entry.decomposition,
      success_rate: entry.success_rate,
    })
  }
  addToolWorkflow(entry: ToolWorkflowEntry): void {
    this.insertEntry(ENTRY_TYPES.toolWorkflow, null, null, { tool_id: entry.tool_id, workflow_steps: entry.workflow_steps, success_rate: entry.success_rate })
  }
  addVerificationPlan(entry: VerificationPlanEntry): void {
    this.insertEntry(ENTRY_TYPES.verificationPlan, null, entry.task_type, { task_type: entry.task_type, layers: entry.layers, success_rate: entry.success_rate })
  }
  addRecoverySequence(entry: RecoverySequenceEntry): void {
    this.insertEntry(ENTRY_TYPES.recoverySequence, entry.failure_class || null, null, {
      failure_class: entry.failure_class,
      strategy_sequence: entry.strategy_sequence,
      success_rate: entry.success_rate,
      strategy: entry.strategy_sequence[entry.strategy_sequence.length - 1] ?? '',
      switch_triggers: [],
    })
  }

  /** The run's outcome stays in this process, as in the in-memory and file stores (there is no table for it). */
  updateExperienceStore(runId: string, outcome: Record<string, unknown>): void {
    this.runs.set(runId, outcome)
  }

  toJSON(): ExperienceStoreData {
    return {
      strategy_weights: { ...this.weights },
      class_priors: { ...this.priors },
      strategy_evidence: { ...this.evidence },
      decompositions: [...this.decompositions],
      tool_workflows: [...this.toolWorkflows],
      verification_plans: [...this.verificationPlans],
      recovery_sequences: [...this.recoverySequences],
      schemaVersion: 1,
    }
  }

  // ── the promotion side: explicit, never called by a run ─────────────────────

  /** Promotes the given entries (by id), or every pending one (optionally of one type), then refreshes. Returns the rows promoted. */
  async promoteEntries(options: { ids?: string[]; entryType?: string } = {}): Promise<number> {
    await this.flush()
    if (!this.ready) return 0
    try {
      let rows: Record<string, unknown>[]
      if (options.ids !== undefined) {
        if (!options.ids.length) return 0
        rows = (await this.pool.query('UPDATE experience_entries SET promoted = true WHERE promoted = false AND id = ANY($1::uuid[]) RETURNING id', [options.ids])).rows
      } else if (options.entryType !== undefined) {
        rows = (await this.pool.query('UPDATE experience_entries SET promoted = true WHERE promoted = false AND entry_type = $1 RETURNING id', [options.entryType])).rows
      } else {
        rows = (await this.pool.query('UPDATE experience_entries SET promoted = true WHERE promoted = false RETURNING id')).rows
      }
      // a promoted CLASS_PRIOR / STRATEGY_EVIDENCE supersedes the older promoted ones of its key (the reads take the newest)
      await this.pool.query(
        `DELETE FROM experience_entries e WHERE e.promoted = true AND e.entry_type = ANY($1::text[]) AND EXISTS (
           SELECT 1 FROM experience_entries n WHERE n.promoted = true AND n.entry_type = e.entry_type
             AND (CASE WHEN e.entry_type = $2 THEN n.payload->>'key' = e.payload->>'key' ELSE n.failure_class = e.failure_class END)
             AND (n.created_at, n.id) > (e.created_at, e.id))`,
        [[ENTRY_TYPES.classPrior, ENTRY_TYPES.strategyEvidence], ENTRY_TYPES.strategyEvidence],
      )
      await this.refresh()
      return rows.length
    } catch (error) {
      this.onError(`experience store: promotion failed: ${error instanceof Error ? error.message : String(error)}`)
      return 0
    }
  }

  /** The unpromoted weight rows with their counts: the offline evaluation's input. */
  async getPendingStrategyWeights(): Promise<Record<string, StrategyWeightSample>> {
    await this.flush()
    if (!this.ready) return {}
    try {
      const { rows } = await this.pool.query('SELECT strategy_type, failure_class, rate, success_count, attempt_count FROM experience_strategy_weights WHERE promoted = false')
      return Object.fromEntries(
        rows.map((r) => [
          `${String(r['strategy_type'])}:${String(r['failure_class'])}`,
          { rate: Number(r['rate']), successCount: Number(r['success_count']), attemptCount: Number(r['attempt_count']) },
        ]),
      )
    } catch {
      return {}
    }
  }

  /** Promotes weight rows: the given keys, or EVERY row when `keys` is absent or empty (Python's `if keys:`: an empty list is falsy). Then refreshes. */
  async promoteStrategyWeights(keys?: string[]): Promise<boolean> {
    await this.flush()
    if (!this.ready) return false
    try {
      if (keys === undefined || keys.length === 0) await this.pool.query('UPDATE experience_strategy_weights SET promoted = true')
      else for (const key of keys) await this.pool.query('UPDATE experience_strategy_weights SET promoted = true WHERE strategy_type = $1 AND failure_class = $2', splitKey(key))
      await this.refresh()
      return true
    } catch {
      return false
    }
  }

  /** Python's `evaluate_candidate_strategy_weights`: judges every pending candidate, promotes nothing. */
  async evaluateCandidates(minSampleSize = 5, minSuccessRate = 0.5): Promise<OfflineEvalResult[]> {
    return Object.entries(await this.getPendingStrategyWeights()).map(([key, s]) => {
      const reason = s.attemptCount < minSampleSize ? 'insufficient_sample' : s.rate < minSuccessRate ? 'below_min_success_rate' : 'passed'
      return { key, candidateRate: s.rate, sampleSize: s.attemptCount, promoted: reason === 'passed', reason }
    })
  }

  /** Python's `run_offline_eval_pipeline`: evaluates every pending weight candidate and promotes the ones that pass. */
  async runOfflineEvalPipeline(minSampleSize = 5, minSuccessRate = 0.5): Promise<OfflineEvalResult[]> {
    const results = await this.evaluateCandidates(minSampleSize, minSuccessRate)
    const passed = results.filter((r) => r.promoted).map((r) => r.key)
    if (passed.length) await this.promoteStrategyWeights(passed)
    return results
  }

  /** Waits for the writes, then closes the pool. */
  async close(): Promise<void> {
    await this.flush()
    await this.pool.end()
  }
}

/** The operator's side of the promotion boundary, as the harness API serves it (`experience/refresh`, `experience/promote`). */
export function experienceAdmin(store: PgExperienceStore): ExperienceAdmin {
  return {
    refresh: () => store.refresh(),
    async query(request) {
      const rows = await store.queryByType(request.entry_type, { ...(request.task_class !== undefined ? { taskClass: request.task_class } : {}), ...(request.limit !== undefined ? { limit: request.limit } : {}) })
      return rows.map((r) => ({ id: r.id, entry_type: r.entryType, failure_class: r.failureClass, task_class: r.taskClass, payload: r.payload, run_id: r.runId, created_at: r.createdAt }))
    },
    async promote(request) {
      const out: Record<string, unknown> = {}
      if (request.entries) out['entries_promoted'] = await store.promoteEntries(request.entry_type !== undefined ? { entryType: request.entry_type } : {})
      if (request.weights === 'all') {
        const pending = Object.keys(await store.getPendingStrategyWeights())
        out['weights_promoted'] = (await store.promoteStrategyWeights()) ? pending.length : 0
      } else if (request.weights === 'pipeline') {
        const results = await store.runOfflineEvalPipeline(request.min_sample_size, request.min_success_rate)
        out['weights_evaluated'] = results.map((r) => ({ key: r.key, rate: r.candidateRate, sample_size: r.sampleSize, promoted: r.promoted, reason: r.reason }))
        out['weights_promoted'] = results.filter((r) => r.promoted).length
      }
      if (!request.entries && request.weights === 'none') await store.refresh()
      return out
    },
  }
}

/** Opens the store on a `pg` pool for `connectionString` (the `pg` package is an optional dependency, loaded here) and reads the promoted rows. Never throws on an unreachable database: the store is then `available: false` until a `refresh()` succeeds. */
export async function openPgExperienceStore(options: ({ connectionString: string } | { pool: PgPoolLike }) & PgExperienceOptions): Promise<PgExperienceStore> {
  let pool: PgPoolLike
  if ('pool' in options) pool = options.pool
  else {
    const moduleName = 'pg'
    let mod: { default?: { Pool: new (config: { connectionString: string }) => PgPoolLike }; Pool?: new (config: { connectionString: string }) => PgPoolLike }
    try {
      mod = await import(/* @vite-ignore */ moduleName)
    } catch (error) {
      throw new Error(`The Postgres experience store needs the "pg" package (install it, or pass a pool). ${(error as Error).message}`)
    }
    const Pool = mod.Pool ?? mod.default?.Pool
    if (!Pool) throw new Error('The "pg" package did not export a Pool')
    // the compose DATABASE_URL names the SQLAlchemy driver: postgresql+asyncpg://
    pool = new Pool({ connectionString: options.connectionString.replace(/^postgresql\+\w+:/, 'postgresql:') })
    // an idle client's error must not take the process down
    ;(pool as unknown as { on?: (event: string, handler: () => void) => void }).on?.('error', () => {})
  }
  const store = new PgExperienceStore(pool, options)
  await store.refresh()
  return store
}
