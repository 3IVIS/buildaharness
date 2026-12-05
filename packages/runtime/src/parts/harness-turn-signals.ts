// The per-turn pieces of a harness run that read the turn's classification and the host's session, in no app's own types: the shared
// complexity signal (risk, task count, durable plan, which tools are consequential, what was exercised, the classifier's verdicts, the
// run state), the filter that keeps a conflict already surfaced this session from being surfaced again, and the live progress record
// of a checkpoint. The classification is a structural type, the risk mapping, the tool effects, the plan and the session are ports.
// Shared part (parts.harness_turn_signals).
import { computeRunState, deriveConsequentialTools, type TurnSignals, type ToolEffectClass } from '@buildaharness/harness'

/** The classifier verdicts the signal reads; an app's classification has at least these. */
export interface SignalClassification<Risk> {
  riskLevel: Risk
  needsGrounding?: boolean
  ambiguity?: TurnSignals['ambiguity']
  userPosture?: TurnSignals['userPosture']
  pushbackOnPriorTurn?: boolean
  statesConstraint?: boolean
}

export interface TurnSignalInput<Risk> {
  classification: SignalClassification<Risk>
  /** The app's risk level as the harness's `TurnSignals['riskLevel']`. */
  toTaskRisk(risk: Risk): TurnSignals['riskLevel']
  tasks: readonly { status: string }[]
  hasDurablePlan: boolean
  /** Effect class of every tool the turn may use: a tool whose effect is write or execute (or unknown) is consequential. */
  toolEffects: Record<string, ToolEffectClass>
  /** Names of the tools actually exercised so far this turn. */
  exercised: readonly string[]
  /** True when anything untrusted (a fetched page, a tool result) is in the context. */
  untrustedContentInContext: boolean
}

/** The turn's complexity signal. A finished task counts as an outcome (a failed one as a failure) for the run state. */
export function buildTurnSignals<Risk>(input: TurnSignalInput<Risk>): TurnSignals {
  const c = input.classification
  return {
    riskLevel: input.toTaskRisk(c.riskLevel),
    taskCount: input.tasks.length,
    hasDurablePlan: input.hasDurablePlan,
    consequentialTools: deriveConsequentialTools(Object.keys(input.toolEffects), input.toolEffects),
    exercisedTools: new Set(input.exercised),
    needsGrounding: c.needsGrounding,
    ambiguity: c.ambiguity,
    userPosture: c.userPosture,
    pushbackOnPriorTurn: c.pushbackOnPriorTurn,
    statesConstraint: c.statesConstraint,
    runState: computeRunState({
      outcomes: input.tasks.filter((t) => t.status === 'COMPLETE' || t.status === 'FAILED').map((t) => t.status === 'FAILED'),
      untrustedContentInContext: input.untrustedContentInContext,
    }),
  } as TurnSignals
}

export interface NotifiedContradictionPorts<S> {
  /** Signatures already surfaced this session. */
  seen(): Promise<S>
  /** Remembers one signature; `seen` is the set `seen()` returned. */
  record(seen: S, signature: string): Promise<void>
  has(seen: S, signature: string): boolean
}

/**
 * Keeps only the conflicts not surfaced before this session, and remembers each one kept. A conflict's signature is its beliefs'
 * statements (an id with no statement stands for itself), sorted and joined, so the same conflict found again from a fresh
 * world model has the same signature.
 */
export async function filterNewContradictions<C extends { beliefIds: Iterable<string> }, S>(
  contradictions: readonly C[],
  statementById: ReadonlyMap<string, string>,
  ports: NotifiedContradictionPorts<S>,
): Promise<C[]> {
  const seen = await ports.seen()
  const kept: C[] = []
  for (const c of contradictions) {
    const signature = [...c.beliefIds].map((id) => statementById.get(id) ?? id).sort().join(' ')
    if (ports.has(seen, signature)) continue
    await ports.record(seen, signature)
    kept.push(c)
  }
  return kept
}

export interface CheckpointShape<S extends string = string> {
  progress: { stepsUsed: number; nodeExecutionOrder: readonly string[] }
  runState: { taskGraph: { tasks: readonly { id: string; status: S }[] } }
}

export interface CheckpointProgress<P, S extends string = string> {
  stepsUsed: number
  maxSteps: number
  currentNode: string | undefined
  planPosition: P | undefined
  planTasks: { id: string; status: S }[] | undefined
}

/** What a caller sees while a run is going: steps used, the node just run, and (with a durable plan) the position and each task's status. */
export function checkpointProgress<P, S extends string = string>(
  checkpoint: CheckpointShape<S>,
  options: { maxSteps: number; hasPlan: boolean; planPosition(tasks: CheckpointShape<S>['runState']['taskGraph']['tasks']): P | null | undefined },
): CheckpointProgress<P, S> {
  const tasks = checkpoint.runState.taskGraph.tasks
  return {
    stepsUsed: checkpoint.progress.stepsUsed,
    maxSteps: options.maxSteps,
    currentNode: checkpoint.progress.nodeExecutionOrder.at(-1),
    planPosition: options.hasPlan ? options.planPosition(tasks) ?? undefined : undefined,
    planTasks: options.hasPlan ? tasks.map((t) => ({ id: t.id, status: t.status })) : undefined,
  }
}
