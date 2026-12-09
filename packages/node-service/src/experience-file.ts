// The experience store of the harness canvas nodes, kept in one JSON file so that what the runs learned outlives the
// service (open point 3 of the plan: the Python Postgres tables are not needed for the compiled flows' warm start).
// Every change writes the whole file atomically; the file is small (weights, priors, a few sequences).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { InMemoryExperienceStore, type ExperienceStore, type ExperienceStoreData } from '@buildaharness/harness'
import type { StrategyEvidence } from '@buildaharness/harness'

export function fileExperienceStore(path: string): ExperienceStore {
  let inner = new InMemoryExperienceStore()
  try {
    inner = InMemoryExperienceStore.fromJSON(JSON.parse(readFileSync(path, 'utf8')) as ExperienceStoreData)
  } catch (error) {
    // no file yet is a fresh store; an unreadable one is also (experience is never on the correctness path), but it is not overwritten until something changes
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`node service: experience store ${path} unreadable, starting empty`)
  }
  const save = (): void => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const next = `${path}.${randomUUID()}.tmp`
    writeFileSync(next, JSON.stringify(inner.toJSON()), { mode: 0o600 })
    renameSync(next, path)
  }
  const changing =
    <A extends unknown[]>(change: (...args: A) => void) =>
    (...args: A): void => {
      change(...args)
      save()
    }
  return {
    get available() {
      return true
    },
    getStrategyWeights: () => inner.getStrategyWeights(),
    setStrategyWeight: changing((key: string, weight: number) => inner.setStrategyWeight(key, weight)),
    getStrategyEvidence: () => inner.getStrategyEvidence(),
    setStrategyEvidence: changing((key: string, evidence: StrategyEvidence) => inner.setStrategyEvidence(key, evidence)),
    getClassPriors: () => inner.getClassPriors(),
    setClassPrior: changing((failureClass: string, prior: number) => inner.setClassPrior(failureClass, prior)),
    getDecompositions: () => inner.getDecompositions(),
    addDecomposition: changing((entry: Parameters<ExperienceStore['addDecomposition']>[0]) => inner.addDecomposition(entry)),
    getToolWorkflows: () => inner.getToolWorkflows(),
    addToolWorkflow: changing((entry: Parameters<ExperienceStore['addToolWorkflow']>[0]) => inner.addToolWorkflow(entry)),
    getVerificationPlans: () => inner.getVerificationPlans(),
    addVerificationPlan: changing((entry: Parameters<ExperienceStore['addVerificationPlan']>[0]) => inner.addVerificationPlan(entry)),
    getRecoverySequences: () => inner.getRecoverySequences(),
    addRecoverySequence: changing((entry: Parameters<ExperienceStore['addRecoverySequence']>[0]) => inner.addRecoverySequence(entry)),
    updateExperienceStore: (runId, outcome) => inner.updateExperienceStore(runId, outcome),
    toJSON: () => inner.toJSON(),
  }
}
