// The order of one turn as data. A turn is a list of stages that run in order; each stage is a function of the turn's working state and either
// lets the next stage run or finishes the turn with its result (the early returns of a long turn function). The list, with the points where a
// stage may stop the turn to wait for a person, is plain data a design can hold; the stage functions are the app's, given by name.
import type { TokenUsage } from '../llm-client'

/** One entry of the stage list. `pauses` names the statuses at which this stage may finish the turn to wait for a person or an answer. */
export interface TurnStageSpec {
  id: string
  pauses?: string[]
}

/** The order of a turn: what a design's `turn` section holds. */
export interface TurnDesign {
  stages: TurnStageSpec[]
}

/** What a stage tells the sequencer: go on to the next stage, or finish the turn with this result. */
export type TurnStageOutcome<R> = { done: false } | { done: true; result: R }

/** Go on to the next stage. */
export const proceedTurn = (): { done: false } => ({ done: false })

/** Finish the turn: no later stage runs. */
export const finishTurn = <R>(result: R): { done: true; result: R } => ({ done: true, result })

/** The stage functions by stage id. Each gets the turn's working state, which it may change for the stages after it. */
export type TurnStageHandlers<C, R> = Record<string, (state: C) => Promise<TurnStageOutcome<R>>>

export class TurnSequencerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TurnSequencerError'
  }
}

export interface TurnRun<R> {
  result: R
  /** The id of the stage that finished the turn. */
  stage: string
  /** The stages that ran, in order, the finishing one last. */
  ran: string[]
}

/** The problems with a design and its handlers; empty when the turn can run. Every stage needs a handler, every handler a stage, ids are unique. */
export function checkTurn(design: TurnDesign, handlers: Record<string, unknown>): string[] {
  const problems: string[] = []
  if (design.stages.length === 0) problems.push('the turn has no stages')
  const seen = new Set<string>()
  for (const { id } of design.stages) {
    if (seen.has(id)) problems.push(`stage "${id}" is listed twice`)
    seen.add(id)
    if (typeof handlers[id] !== 'function') problems.push(`stage "${id}" has no function`)
  }
  for (const id of Object.keys(handlers)) if (!seen.has(id)) problems.push(`function "${id}" is not a stage of the turn`)
  return problems
}

/**
 * Run the stages in order until one finishes the turn. An error a stage throws goes out unchanged and later stages do not run (the turn's own
 * clean-up belongs inside the stage that needs it). A turn in which no stage finishes is an error of the design, never a silent empty result.
 * The design is checked first.
 */
export async function runTurnStages<C, R>(design: TurnDesign, handlers: TurnStageHandlers<C, R>, state: C): Promise<TurnRun<R>> {
  const problems = checkTurn(design, handlers)
  if (problems.length > 0) throw new TurnSequencerError(`The turn cannot run: ${problems.join('; ')}.`)
  const ran: string[] = []
  for (const { id } of design.stages) {
    ran.push(id)
    const outcome = await handlers[id]!(state)
    if (outcome.done) return { result: outcome.result, stage: id, ran }
  }
  throw new TurnSequencerError(`No stage finished the turn (stages run: ${ran.join(', ')}).`)
}

/** The statuses at which a turn may stop to wait, from the design: what a screen or a resume path can expect. */
export function turnPauses(design: TurnDesign): string[] {
  return [...new Set(design.stages.flatMap((s) => s.pauses ?? []))]
}

/** Usage of every model call of a turn added together; `total()` is undefined until a call reports usage. */
export interface UsageAccumulator {
  add(usage: TokenUsage): void
  total(): TokenUsage | undefined
}

/** `base` plus `usage`: cost and cached tokens appear in the total only once a call has reported them. */
export function addUsage(base: TokenUsage | undefined, usage: TokenUsage): TokenUsage {
  return {
    inputTokens: (base?.inputTokens ?? 0) + usage.inputTokens,
    outputTokens: (base?.outputTokens ?? 0) + usage.outputTokens,
    costUsd: usage.costUsd !== undefined ? (base?.costUsd ?? 0) + usage.costUsd : base?.costUsd,
    cachedInputTokens: usage.cachedInputTokens !== undefined ? (base?.cachedInputTokens ?? 0) + usage.cachedInputTokens : base?.cachedInputTokens,
  }
}

export function createUsageAccumulator(initial?: TokenUsage): UsageAccumulator {
  let total = initial
  return {
    add: (usage) => {
      total = addUsage(total, usage)
    },
    total: () => total,
  }
}
