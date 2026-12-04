// The options of one harness run, in one table. An app hands over its model-backed checks (by name), the gates that decide which of
// them are wired, its switches, the supervisor's decider, the layer policy and the hooks it wants told, and gets back the options
// object in the order the harness has always been given its keys: a switch or check that is off leaves its key present with undefined,
// a group exists only while its gate holds, and the supervisor's decisions and questions are reported as one event each on the app's
// event channel. What each check asks the model, the flags and plans behind the gates and the event shape are the app's.
// Moved from Aielia's harness bridge (`run`, buildRunOptions); held by harness-bridge.differential.test.ts and
// harness-bridge-options.differential.test.ts. Shared part (parts.harness_run_assembly). No node:* and no DOM imports.
import type { HarnessRunOptions, Task, SupervisorDirective, UserQuestionData } from '@buildaharness/harness'
import { harnessOptionsBuilder, forwardLayerActivity, layerLine, type LayerEvent } from './harness-options'
import { semanticCheckEntries, type SemanticChecks, type SemanticCheckGates, type SemanticCheckExtras } from './harness-checks'

/** The layers whose hook is asked "is this layer on" while the run goes. */
export type HookLayer = 'semantic_contradiction' | 'change_review' | 'failure_match' | 'criterion_coverage'

export interface HarnessRunAssemblyPorts<E extends LayerEvent, P> {
  initialTasks: Task[]
  /** The harness's own step ceiling; at least the number of initial tasks. */
  maxSteps: number
  factExtractor: HarnessRunOptions['factExtractor']
  complexitySignal: HarnessRunOptions['complexitySignal']
  layerPolicy: HarnessRunOptions['layerPolicy']
  /** Present only in the mode that re-reads the policy after failures. */
  reevaluateLayerPolicy?: HarnessRunOptions['reevaluateLayerPolicy']
  /** Which plan answers a hook: the failure match reads `failurePlan`, every other layer the live plan. */
  hooks: { failurePlan: P; live: () => P; enabled: (layer: HookLayer, plan: P) => boolean }
  /** The app's one event channel: layer reports and the supervisor's lines. */
  emit?: (event: E) => void
  /** The harness's on/off switches, in key order. */
  switches: ReadonlyArray<readonly [keyof HarnessRunOptions, unknown]>
  runInvestigation?: HarnessRunOptions['runInvestigation']
  /** `on` truthy wires the supervisor's decider and the question channel; both report on `emit`. */
  supervisor: { on: unknown; decide: NonNullable<HarnessRunOptions['supervisorDecider']> }
  /** The facts the change reviewer may weigh. */
  changeReviewFacts: ReturnType<NonNullable<HarnessRunOptions['changeReviewFacts']>>
  onReviewConflict?: HarnessRunOptions['onReviewConflict']
  onFailureModeSwitch?: HarnessRunOptions['onFailureModeSwitch']
  onLearnedStrategySwitch?: HarnessRunOptions['onLearnedStrategySwitch']
  isCheckableCriterion?: HarnessRunOptions['isCheckableCriterion']
  onTaskNotAccomplished?: HarnessRunOptions['onTaskNotAccomplished']
  shouldPause?: HarnessRunOptions['shouldPause']
  askMode: boolean
  updateChannel?: HarnessRunOptions['updateChannel']
  /** Reports a mid-turn update check that failed (the message, as the app words it on its channel). */
  onUpdateChannelError: (message: string) => void
  checks: SemanticChecks
  gates: SemanticCheckGates
  extras?: SemanticCheckExtras
}

export function assembleHarnessRunOptions<E extends LayerEvent, P>(ports: HarnessRunAssemblyPorts<E, P>): HarnessRunOptions {
  const o = harnessOptionsBuilder<HarnessRunOptions>()
  const sem = semanticCheckEntries(o, ports.checks, ports.gates, ports.extras)
  const { emit } = ports
  return o.assemble([
    o.set('initialTasks', ports.initialTasks),
    o.set('max_steps', ports.maxSteps),
    o.set('factExtractor', ports.factExtractor),
    o.set('complexitySignal', ports.complexitySignal),
    o.set('layerPolicy', ports.layerPolicy),
    o.set('reevaluateLayerPolicy', ports.reevaluateLayerPolicy),
    o.set('hookEnabled', (layer: HookLayer) => ports.hooks.enabled(layer, layer === 'failure_match' ? ports.hooks.failurePlan : ports.hooks.live())),
    o.set('onLayerActivity', forwardLayerActivity<E>((e) => emit?.(e))),
    ...o.flags(ports.switches),
    o.set('runInvestigation', ports.runInvestigation),
    o.gated('supervisorDecider', ports.supervisor.on, () => ports.supervisor.decide),
    o.set('onSupervisorDirective', (directive: SupervisorDirective) => {
      emit?.(layerLine<E>('supervisor', directive.action !== 'CONTINUE', `${directive.action}: ${directive.rationale}`))
    }),
    o.gated('askUser', ports.supervisor.on, () => (q: UserQuestionData) => {
      emit?.(layerLine<E>('supervisor', true, `ASK_USER: ${q.question}`))
    }),
    sem.contradictionChecker,
    o.set('changeReviewFacts', () => ports.changeReviewFacts),
    o.set('onReviewConflict', ports.onReviewConflict),
    o.set('onFailureModeSwitch', ports.onFailureModeSwitch),
    o.set('onLearnedStrategySwitch', ports.onLearnedStrategySwitch),
    o.set('isCheckableCriterion', ports.isCheckableCriterion),
    sem.tokenBudget,
    sem.reviewerRevision,
    sem.hypotheses,
    sem.semanticChangeReviewer,
    sem.semanticFailureMatcher,
    sem.semanticCriterionCoverage,
    o.set('onTaskNotAccomplished', ports.onTaskNotAccomplished),
    sem.semanticConstraintJudge,
    sem.callerConstraints,
    sem.semanticTaskCompletion,
    o.set('shouldPause', ports.shouldPause),
    o.set('askMode', ports.askMode ? ('enabled' as const) : ('disabled' as const)),
    o.set('updateChannel', ports.updateChannel),
    o.set('onUpdateChannelError', (error: unknown) => ports.onUpdateChannelError(`mid-turn update check failed: ${error instanceof Error ? error.message : String(error)}`)),
  ])
}
