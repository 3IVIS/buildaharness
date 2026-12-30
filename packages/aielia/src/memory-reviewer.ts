import type { ChatMessage, ILLMClient, TokenUsage } from '@buildaharness/runtime'
import {
  FactMemoryReviewer, FactReviewTrigger, buildUserDigest, proposeMemoryOps as coreProposeMemoryOps, verifyMemoryOps as coreVerifyMemoryOps,
  DEFAULT_REVIEW_EVERY, MAX_REVIEW_OPS,
  type ReviewOp as CoreReviewOp, type VerifiedReviewOp as CoreVerifiedReviewOp, type ReviewerInput as CoreReviewerInput, type ReviewScope, type ReviewVerification, type ReviewRunResult as CoreReviewRunResult, type ReviewerMemoryPort,
} from '@buildaharness/runtime'
import type { MemoryService, StageReviewerResult } from './memory-service.js'
import type { UserFact, CandidateJudgement } from './fact-extraction.js'
import type { FactCategory } from './turn-intent-classifier.js'

/**
 * M4 of the agent memory framework plan: a post-turn, cross-turn memory reviewer. The reviewer and verifier calls, the user
 * digest, the trigger counter and the run orchestration are the shared part
 * (`packages/runtime/src/parts/fact-memory-reviewer.ts`, layer 3 of `parts.fact_memory`); this file keeps what is the app's:
 * the flags read from the environment, the fact category and judgement types, and `MemoryService` as the staging port.
 * Staged by default (decision D1); no keyword, regex or substring judgement of natural language anywhere.
 */
export { buildUserDigest, DEFAULT_REVIEW_EVERY, MAX_REVIEW_OPS }
export type { ReviewScope, ReviewVerification }

/** `AUDIT_MEMORY_REVIEWER`: default **OFF** (opt-in layer; M4 always ships off). `1`/`true`/`on`/`yes`/`enabled` enables. */
export function memoryReviewerEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(String(source.AUDIT_MEMORY_REVIEWER ?? '').trim().toLowerCase())
}

/** `AUDIT_MEMORY_REVIEWER_VERIFY`: the bounded verifier call. Default ON when the reviewer runs; a falsy value skips it (the negative control: ops are then staged unverified). */
export function memoryReviewerVerifyEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_MEMORY_REVIEWER_VERIFY ?? '').trim().toLowerCase()
  return raw === '' || !['0', 'false', 'off', 'no', 'disabled'].includes(raw)
}

/** `AUDIT_MEMORY_REVIEWER_EVERY`: review every N user turns. Default 5 (to be calibrated in the pilot). */
export function memoryReviewerEvery(env?: Record<string, string | undefined>): number {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const n = Number(source.AUDIT_MEMORY_REVIEWER_EVERY)
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_REVIEW_EVERY
}

/** One typed operation the reviewer proposes (the app's category and judgement types). */
export type ReviewOp = Omit<CoreReviewOp, 'category' | 'judgement'> & { category?: FactCategory; judgement?: CandidateJudgement }
export type VerifiedReviewOp = ReviewOp & Pick<CoreVerifiedReviewOp, 'verification' | 'reason'>
export type ReviewerInput = CoreReviewerInput

/** One bounded reviewer call. Returns no ops (never throws) on any error or unparseable output: a failed review writes nothing. */
export async function proposeMemoryOps(input: ReviewerInput, llmClient: ILLMClient, model?: string, onUsage?: (usage: TokenUsage) => void): Promise<ReviewOp[]> {
  return (await coreProposeMemoryOps(input, llmClient, model, onUsage)) as ReviewOp[]
}

/** One bounded verifier call, fail-open: an error or a missing verdict leaves the op `not_checked`. */
export async function verifyMemoryOps(ops: readonly ReviewOp[], input: ReviewerInput, llmClient: ILLMClient, model?: string, onUsage?: (usage: TokenUsage) => void): Promise<VerifiedReviewOp[]> {
  return (await coreVerifyMemoryOps(ops, input, llmClient, model, onUsage)) as VerifiedReviewOp[]
}

/** The facts the reviewer must read through `UserFact` shape: re-exported so the staging method has one type to take. */
export type ReviewerFact = UserFact

/** Trigger bookkeeping with the app's flag (`AUDIT_MEMORY_REVIEWER_EVERY`). */
export class ReviewTrigger extends FactReviewTrigger {
  constructor(every: () => number = memoryReviewerEvery) { super(every) }
}

export type ReviewRunResult = CoreReviewRunResult<StageReviewerResult>

/** `MemoryService` as the shared reviewer's port; the app's op type is the shared one with narrower category names. */
function stagingPort(service: MemoryService): ReviewerMemoryPort<UserFact, StageReviewerResult> {
  return {
    isMemoryOff: () => service.isMemoryOff(),
    getDurableFacts: () => service.getDurableFacts(),
    getInjectedBlock: () => service.getInjectedBlock(),
    withoutForgotten: (ops, onUsage) => service.withoutForgotten(ops as VerifiedReviewOp[], onUsage),
    stageReviewerOps: (sessionId, ops, durable, signal) => service.stageReviewerOps(sessionId, ops as VerifiedReviewOp[], durable, signal),
  }
}

/** The shared reviewer over `MemoryService`, with the app's flags. */
export class MemoryReviewer extends FactMemoryReviewer<UserFact, StageReviewerResult> {
  constructor(memoryService: MemoryService, llmClient: ILLMClient, model: () => string | undefined, getTranscript: (sessionId: string) => Promise<ChatMessage[]>) {
    super(stagingPort(memoryService), llmClient, model, getTranscript, { every: memoryReviewerEvery, verifyEnabled: memoryReviewerVerifyEnabled })
  }
}
