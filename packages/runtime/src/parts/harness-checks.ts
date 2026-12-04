// The semantic checks of one harness run, by name. The harness wires about a dozen model-backed judgements as options (a
// contradiction check, a change reviewer, a failure matcher, a criterion-coverage check, a constraint judge, a task-completion
// check, competing hypotheses and their judge, a reviewer revision, standing constraints, a token budget). What is the same in
// every app is the shape: each check is one option key that is wired only while its own gate holds, and a check that is gated off
// must leave its key present with undefined and never be built. What is the app's: what each check asks the model, the flags and
// plan that decide the gates, and the notes. The app passes the checks (a port per name) and the gates; the part returns the
// entries for `harnessOptionsBuilder.assemble`, by name, so the app keeps the order of the keys it needs. Typed from the harness's
// own option types. Shared part (parts.harness_checks).
import type { HarnessRunOptions } from '@buildaharness/harness'
import type { HarnessOptionEntry, HarnessOptionsBuilder } from './harness-options'

type Opt<K extends keyof HarnessRunOptions> = NonNullable<HarnessRunOptions[K]>

/** The model-backed checks an app supplies, one port per name. A check that is gated off is never read. */
export interface SemanticChecks {
  contradiction?: Opt<'contradictionChecker'>
  changeReview?: Opt<'semanticChangeReviewer'>
  failureMatch?: Opt<'semanticFailureMatcher'>
  criterionCoverage?: Opt<'semanticCriterionCoverage'>
  constraintJudge?: Opt<'semanticConstraintJudge'>
  taskCompletion?: Opt<'semanticTaskCompletion'>
  /** Asks for competing explanations. */
  hypotheses?: Opt<'semanticHypotheses'>
  hypothesisJudge?: Opt<'semanticHypothesisJudge'>
  /** The reviewer's verdict sends the last answer back once: the note to give the proposer. */
  reviewerRevision?: Opt<'reviewerRevision'>
}

/** Truthy: the check is wired. Falsy: its key is present with undefined. The app evaluates its own flags and plan. */
export interface SemanticCheckGates {
  contradiction?: unknown
  changeReview?: unknown
  failureMatch?: unknown
  criterionCoverage?: unknown
  constraintJudge?: unknown
  taskCompletion?: unknown
  hypotheses?: unknown
  reviewerRevision?: unknown
  /** Standing constraints and their revision hook go in together. */
  callerConstraints?: unknown
  tokenBudget?: unknown
}

/** What a group of keys carries besides the check itself. */
export interface SemanticCheckExtras {
  onSemanticHypothesis?: HarnessRunOptions['onSemanticHypothesis']
  onReviewerRevision?: HarnessRunOptions['onReviewerRevision']
  callerConstraints?: string[]
  onConstraintRevision?: HarnessRunOptions['onConstraintRevision']
  tokenBudget?: { total: number; used: () => number }
}

export interface SemanticCheckEntries {
  contradictionChecker: HarnessOptionEntry
  semanticChangeReviewer: HarnessOptionEntry
  semanticFailureMatcher: HarnessOptionEntry
  semanticCriterionCoverage: HarnessOptionEntry
  semanticConstraintJudge: HarnessOptionEntry
  semanticTaskCompletion: HarnessOptionEntry
  /** `semanticHypotheses`, `semanticHypothesisJudge` and `onSemanticHypothesis`, together. */
  hypotheses: HarnessOptionEntry
  /** `reviewerRevision` and `onReviewerRevision`, together. */
  reviewerRevision: HarnessOptionEntry
  /** `callerConstraints` and `onConstraintRevision`, together. */
  callerConstraints: HarnessOptionEntry
  /** `tokenBudget`. */
  tokenBudget: HarnessOptionEntry
}

/** The entries for each semantic check by name. A check is read from `checks` only while its gate holds. */
export function semanticCheckEntries(
  o: HarnessOptionsBuilder<HarnessRunOptions>,
  checks: SemanticChecks,
  gates: SemanticCheckGates,
  extras: SemanticCheckExtras = {},
): SemanticCheckEntries {
  return {
    contradictionChecker: o.gated('contradictionChecker', gates.contradiction, () => checks.contradiction!),
    semanticChangeReviewer: o.gated('semanticChangeReviewer', gates.changeReview, () => checks.changeReview!),
    semanticFailureMatcher: o.gated('semanticFailureMatcher', gates.failureMatch, () => checks.failureMatch!),
    semanticCriterionCoverage: o.gated('semanticCriterionCoverage', gates.criterionCoverage, () => checks.criterionCoverage!),
    semanticConstraintJudge: o.gated('semanticConstraintJudge', gates.constraintJudge, () => checks.constraintJudge!),
    semanticTaskCompletion: o.gated('semanticTaskCompletion', gates.taskCompletion, () => checks.taskCompletion!),
    hypotheses: o.group(gates.hypotheses, () => ({
      semanticHypotheses: checks.hypotheses!,
      semanticHypothesisJudge: checks.hypothesisJudge!,
      onSemanticHypothesis: extras.onSemanticHypothesis,
    })),
    reviewerRevision: o.group(gates.reviewerRevision, () => ({ reviewerRevision: checks.reviewerRevision!, onReviewerRevision: extras.onReviewerRevision })),
    callerConstraints: o.group(gates.callerConstraints, () => ({ callerConstraints: extras.callerConstraints!, onConstraintRevision: extras.onConstraintRevision })),
    tokenBudget: o.group(gates.tokenBudget, () => ({ tokenBudget: { total: extras.tokenBudget!.total, used: extras.tokenBudget!.used } })),
  }
}
