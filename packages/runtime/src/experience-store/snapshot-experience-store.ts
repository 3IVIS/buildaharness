import {
  InMemoryExperienceStore,
  type ExperienceStore,
  type ExperienceStoreData,
  type StrategyWeightKey,
  type StrategyEvidence,
  type DecompositionEntry,
  type ToolWorkflowEntry,
  type VerificationPlanEntry,
  type RecoverySequenceEntry,
} from '@buildaharness/harness'

/**
 * What the persistent ExperienceStores share. The harness's ExperienceStore interface is fully synchronous (HarnessRuntime calls
 * it mid-loop), but no storage here is. So an InMemoryExperienceStore is the synchronous source of truth and a store built on this
 * class only says how to `persist()` a snapshot in the background after every change. A storage failure is swallowed (the
 * harness's own "unavailable store degrades to a silent no-op" contract), so it never breaks a run.
 */
export abstract class SnapshotExperienceStore implements ExperienceStore {
  protected constructor(protected readonly inner: InMemoryExperienceStore) {}

  protected abstract persist(): void

  get available(): boolean {
    return true
  }

  getStrategyWeights(): Record<StrategyWeightKey, number> {
    return this.inner.getStrategyWeights()
  }

  setStrategyWeight(key: StrategyWeightKey, weight: number): void {
    this.inner.setStrategyWeight(key, weight)
    this.persist()
  }

  getClassPriors(): Record<string, number> {
    return this.inner.getClassPriors()
  }

  getStrategyEvidence(): Record<StrategyWeightKey, StrategyEvidence> {
    return this.inner.getStrategyEvidence()
  }

  setStrategyEvidence(key: StrategyWeightKey, evidence: StrategyEvidence): void {
    this.inner.setStrategyEvidence(key, evidence)
    this.persist()
  }

  setClassPrior(failureClass: string, prior: number): void {
    this.inner.setClassPrior(failureClass, prior)
    this.persist()
  }

  getDecompositions(): DecompositionEntry[] {
    return this.inner.getDecompositions()
  }

  addDecomposition(entry: DecompositionEntry): void {
    this.inner.addDecomposition(entry)
    this.persist()
  }

  getToolWorkflows(): ToolWorkflowEntry[] {
    return this.inner.getToolWorkflows()
  }

  addToolWorkflow(entry: ToolWorkflowEntry): void {
    this.inner.addToolWorkflow(entry)
    this.persist()
  }

  getVerificationPlans(): VerificationPlanEntry[] {
    return this.inner.getVerificationPlans()
  }

  addVerificationPlan(entry: VerificationPlanEntry): void {
    this.inner.addVerificationPlan(entry)
    this.persist()
  }

  getRecoverySequences(): RecoverySequenceEntry[] {
    return this.inner.getRecoverySequences()
  }

  addRecoverySequence(entry: RecoverySequenceEntry): void {
    this.inner.addRecoverySequence(entry)
    this.persist()
  }

  updateExperienceStore(runId: string, outcome: Record<string, unknown>): void {
    this.inner.updateExperienceStore(runId, outcome)
    this.persist()
  }

  toJSON(): ExperienceStoreData {
    return this.inner.toJSON()
  }
}
