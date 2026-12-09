// Runs the language-neutral cases of fixtures/experience-store.cases.json against the TypeScript Postgres experience store.
// scripts/harness-conformance/run_py_experience.py runs the same file against adapter/harness/experience_store.py; the `expect` of every
// observe step is what Python gave. Used by experience-pg.test.ts (and by tsx for a live comparison).
import { PgExperienceStore, type PgPoolLike } from './experience-pg'

export type Step =
  | { op: 'decomposition'; task_type: string; steps: string[] }
  | { op: 'tool_workflow'; tool_id: string; steps: string[] }
  | { op: 'verification_plan'; task_type: string; layers: string[] }
  | { op: 'recovery'; failure_class: string; sequence: string[] }
  | { op: 'attempts'; key: string; outcomes: boolean[] }
  | { op: 'promote_entries'; entry_type?: string }
  | { op: 'promote_weights'; keys?: string[] }
  | { op: 'pipeline'; min_sample_size?: number; min_success_rate?: number }
  | { op: 'observe'; expect: unknown }

export interface Case {
  name: string
  entry_limit?: number
  steps: Step[]
}

export const DEFAULT_LIMIT = 100

/** The tables as a reader sees them, without ids, run ids and times. The same two queries run in the Python runner. */
export async function tableRows(pool: PgPoolLike): Promise<{ rows: unknown[]; weight_rows: unknown[] }> {
  const entries = await pool.query(`SELECT entry_type, failure_class, task_class, payload, promoted FROM experience_entries WHERE entry_type NOT IN ('STRATEGY_EVIDENCE', 'CLASS_PRIOR') ORDER BY entry_type, payload::text, failure_class, task_class`)
  const weights = await pool.query('SELECT strategy_type, failure_class, success_count, attempt_count, rate, promoted FROM experience_strategy_weights ORDER BY strategy_type, failure_class')
  return {
    rows: entries.rows.map((r) => ({ entry_type: r['entry_type'], failure_class: r['failure_class'], task_class: r['task_class'], payload: r['payload'], promoted: r['promoted'] })),
    weight_rows: weights.rows.map((r) => ({
      strategy_type: r['strategy_type'],
      failure_class: r['failure_class'],
      success_count: Number(r['success_count']),
      attempt_count: Number(r['attempt_count']),
      rate: Number(r['rate']),
      promoted: r['promoted'],
    })),
  }
}

/** Empties both tables. */
export async function clearTables(pool: PgPoolLike): Promise<void> {
  await pool.query('TRUNCATE experience_entries, experience_strategy_weights')
}

/** Runs the case's steps on a fresh store; returns what each observe step saw, in order. */
export async function runCase(pool: PgPoolLike, c: Case): Promise<unknown[]> {
  await clearTables(pool)
  const store = new PgExperienceStore(pool, { entryLimit: c.entry_limit ?? DEFAULT_LIMIT })
  await store.refresh()
  const counts = new Map<string, { successes: number; attempts: number }>()
  const evaluations: unknown[] = []
  const seen: unknown[] = []
  for (const step of c.steps) {
    switch (step.op) {
      case 'decomposition':
        store.addDecomposition({ task_type: step.task_type, decomposition: step.steps, success_rate: 1 })
        break
      case 'tool_workflow':
        store.addToolWorkflow({ tool_id: step.tool_id, workflow_steps: step.steps, success_rate: 1 })
        break
      case 'verification_plan':
        store.addVerificationPlan({ task_type: step.task_type, layers: step.layers, success_rate: 1 })
        break
      case 'recovery':
        store.addRecoverySequence({ failure_class: step.failure_class, strategy_sequence: step.sequence, success_rate: 1 })
        break
      case 'attempts': {
        const n = counts.get(step.key) ?? { successes: 0, attempts: 0 }
        for (const ok of step.outcomes) {
          n.attempts += 1
          if (ok) n.successes += 1
        }
        counts.set(step.key, n)
        store.setStrategyEvidence(step.key, { attempts: n.attempts, successes: n.successes, weightedAttempts: n.attempts, weightedSuccesses: n.successes, lastUsedAt: 0, context: '', recent: [], runIds: [], promoted: false })
        store.setStrategyWeight(step.key, n.successes / n.attempts)
        break
      }
      case 'promote_entries':
        await store.promoteEntries(step.entry_type !== undefined ? { entryType: step.entry_type } : {})
        break
      case 'promote_weights':
        await store.promoteStrategyWeights(step.keys)
        break
      case 'pipeline': {
        const results = await store.runOfflineEvalPipeline(step.min_sample_size, step.min_success_rate)
        evaluations.push(results.map((r) => ({ key: r.key, rate: r.candidateRate, sample_size: r.sampleSize, promoted: r.promoted, reason: r.reason })).sort((a, b) => a.key.localeCompare(b.key)))
        break
      }
      case 'observe': {
        await store.flush()
        await store.refresh()
        // newest first, as Python's query_by_type gives them
        const newest = <T>(items: T[]): T[] => [...items].reverse()
        const pending = await store.getPendingStrategyWeights()
        seen.push({
          view: {
            weights: store.getStrategyWeights(),
            decompositions: newest(store.getDecompositions()).map((d) => ({ task_type: d.task_type, steps: d.decomposition })),
            tool_workflows: newest(store.getToolWorkflows()).map((t) => ({ tool_id: t.tool_id, steps: t.workflow_steps })),
            verification_plans: newest(store.getVerificationPlans()).map((v) => ({ task_type: v.task_type, layers: v.layers })),
            recovery_sequences: newest(store.getRecoverySequences()).map((r) => ({ failure_class: r.failure_class, sequence: r.strategy_sequence })),
          },
          ...(await tableRows(pool)),
          pending: Object.fromEntries(Object.entries(pending).map(([k, s]) => [k, [s.rate, s.successCount, s.attemptCount]])),
          evaluations: [...evaluations],
        })
        break
      }
    }
  }
  return seen
}
