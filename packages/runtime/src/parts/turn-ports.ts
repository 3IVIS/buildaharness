import type { PlanRecordBase } from './plans'
import type { GoalGraphBase } from './goal-tree'

/**
 * The three ports the stages of a turn talk to, so a stage's generic logic lives in a part and the app only supplies adapters over
 * its own stores. A port names what a stage needs, not how it is kept.
 */

/** The plan a session is working on. The record type is the app's (it needs only the base fields). */
export interface PlanPort<P extends PlanRecordBase> {
  /** The plan record of a session, or null/undefined when it has none. */
  load(sessionId: string): Promise<P | null | undefined>
  /** Stores the record as the session's plan. */
  save(sessionId: string, plan: P): Promise<void>
  /** A fresh draft record, seeded from a named template or empty. */
  createDraft(templateName: string | null): P
  /** Marks the plan abandoned (and drops what hangs on it). */
  abandon(sessionId: string, plan: P): Promise<void>
}

/** The goal tree of a session. */
export interface GoalPort<R extends GoalGraphBase> {
  /** The stored goal tree, or null/undefined when the session has none. */
  load(sessionId: string): Promise<R | null | undefined>
  /** A tree with no goals, used when none is stored. */
  empty(): R
  save(sessionId: string, record: R): Promise<void>
}

/** A message appended to a conversation. */
export interface SessionMessage {
  role: 'user' | 'assistant'
  content: string
}

/** The conversation and per-session state a stage reads and writes. */
export interface SessionPort {
  appendMessage(sessionId: string, transcriptKey: string, message: SessionMessage): Promise<unknown>
  /** Whether plan drafting is the session's (or the goal thread's) exclusive mode right now. */
  planModeActive(sessionId: string, threadId?: string): Promise<boolean>
  enterPlanMode(sessionId: string, threadId?: string): Promise<unknown>
  exitPlanMode(sessionId: string, threadId?: string): Promise<void>
  /** The rules the user stated for the rest of the session, in order. */
  standingConstraints(sessionId: string): Promise<string[]>
  /** Adds stated rules (merging with what is kept). */
  recordConstraints(sessionId: string, stated: readonly string[]): Promise<unknown>
  /** Removes rules by 1-based position. */
  liftConstraints(sessionId: string, positions: readonly number[]): Promise<unknown>
}

/** The first goal-scope pass of a turn: choose the active thread and save the tree only when the choice switched. Returns the active thread id. */
export async function selectGoalScope<R extends GoalGraphBase>(
  goals: GoalPort<R>,
  sessionId: string,
  select: (record: R) => { switched: boolean; record: R; activeThreadId: string | null },
): Promise<string | undefined> {
  const selection = select((await goals.load(sessionId)) ?? goals.empty())
  if (selection.switched) await goals.save(sessionId, selection.record)
  return selection.activeThreadId ?? undefined
}

/** What a turn's classifier says about the rules a message states or lifts. */
export interface ConstraintClassification {
  statedConstraints?: string[]
  lastingConstraints?: number[]
  liftedConstraints?: number[]
}

/**
 * Records what a message lifts (first, so a rule restated in the same message survives), then what it states (only the rules meant to
 * outlast the answer; a classifier that omitted `lastingConstraints` keeps them all), and returns the rules now in force.
 */
export async function applyStandingConstraints(session: SessionPort, sessionId: string, classification: ConstraintClassification): Promise<string[]> {
  if (classification.liftedConstraints && classification.liftedConstraints.length > 0) await session.liftConstraints(sessionId, classification.liftedConstraints)
  if (classification.statedConstraints && classification.statedConstraints.length > 0) {
    const lasting = classification.lastingConstraints
    await session.recordConstraints(sessionId, lasting ? classification.statedConstraints.filter((_, i) => lasting.includes(i + 1)) : classification.statedConstraints)
  }
  return session.standingConstraints(sessionId)
}

/** What a drafting call answers: a result for the turn, or a fall-through to the ordinary pipeline. */
export type DraftingAnswer<R> = { fallThrough: true } | R

const isFallThrough = <R>(answer: DraftingAnswer<R>): answer is { fallThrough: true } => typeof answer === 'object' && answer !== null && 'fallThrough' in answer

/**
 * The plan-mode stage: while drafting is the session's exclusive mode every message goes to the drafting call and no tool runs.
 * Returns the turn's result, or undefined when the ordinary pipeline should carry on.
 */
export async function routeActivePlanMode<R>(params: { session: SessionPort; sessionId: string; threadId?: string; draft: () => Promise<DraftingAnswer<R>> }): Promise<R | undefined> {
  if (!(await params.session.planModeActive(params.sessionId, params.threadId))) return undefined
  const answer = await params.draft()
  return isFallThrough(answer) ? undefined : answer
}

/**
 * The plan-gate stage: when plan mode is switched on, no plan is active and the message looks plan-shaped, enter drafting and let the
 * drafting call take the turn. A fresh draft that fails outright falls through (the drafting call has already left plan mode).
 */
export async function routePlanAutoEntry<R>(params: {
  /** The rollout switch (off by default: plan-shaped messages then just run as ordinary turns). */
  enabled: boolean
  /** True when a plan is already active: never enter drafting on top of a running plan. */
  planActive: boolean
  /** True when the classifier read the message as plan-shaped. */
  planShaped: boolean
  session: SessionPort
  sessionId: string
  threadId?: string
  onEntered: () => void
  draft: () => Promise<DraftingAnswer<R>>
}): Promise<R | undefined> {
  if (!params.enabled || params.planActive || !params.planShaped) return undefined
  await params.session.enterPlanMode(params.sessionId, params.threadId)
  params.onEntered()
  const answer = await params.draft()
  return isFallThrough(answer) ? undefined : answer
}
