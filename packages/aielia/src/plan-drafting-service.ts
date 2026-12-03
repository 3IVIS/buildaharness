import type { ILLMClient, TokenUsage, MemoryAdapter } from '@buildaharness/runtime'
import { createPlanDraftingLoop, type PlanDraftSeed, type PlanDraftingLoop } from '@buildaharness/runtime'
import { makeQuestionsBatch, validateAskResponse, type AskQuestion, type AskResponse } from '@buildaharness/harness'
import { testAny, getPlanModeCancelPatterns } from './lexical/patterns.js'
import { lexicalActive } from './lexical/lexical-mode.js'
import { draftPlanRevision } from './plan-drafting.js'
import { loadTemplate } from './plan-templates/index.js'
import type { PlanRecord, PlanTaskRecord } from './plan-store.js'
import type { AssistantSession } from './assistant-session.js'
import type { PlanService } from './plan-service.js'
import type { PlanApprovalService } from './plan-approval-service.js'
import type { AssistantTurnResult } from './assistant-types.js'
import type { TraceEvent } from './trace-events.js'
import type { AgentLoop } from './agent-loop.js'
import { verifyPlanDraft } from './plan-verification.js'
import { formatAskResponse } from './ask-response-format.js'

export type { PlanDraftSeed }

/**
 * `{ fallThrough: true }` only ever comes from a *fresh, auto-triggered* entry (`seed` set —
 * assistant.ts's P3 auto-trigger, never PersonalAssistant.enterPlanMode's manual/test entry point)
 * whose very first drafting call failed (malformed/insufficient LLM output, or a thrown error —
 * draftPlanRevision's own try/catch already normalizes both to `null`) — this phase's Validation
 * requires falling back to *not entering plan mode at all* rather than staging a broken draft or
 * getting the user stuck in a "couldn't update the draft" loop they never asked to enter (same
 * "null means fall through" convention `buildPlanFromTemplate` already used). Mirrors
 * `PlanApprovalOutcome`'s exact shape/discipline. A manual `enterPlanMode` entry with no `seed`
 * keeps today's pre-P3 behavior on a failed first draft: stay in drafting, ask the user to
 * rephrase — that path is an explicit, already-active choice to draft, not a guess the system
 * made on the user's behalf.
 */
export type PlanDraftOutcome = { fallThrough: true } | AssistantTurnResult

const { cancelVerbs, planningReferenceMarker } = getPlanModeCancelPatterns()

/** Both an explicit cancel-shaped verb AND a reference to planning/drafting must match — same both-markers-required discipline plan-store.ts's matchTaskCancelAttempt uses, so an unrelated "cancel my flight" said mid-draft doesn't spuriously exit plan mode. */
function isCancelPlanningPhrase(message: string): boolean {
  if (!lexicalActive('plan-mode')) return false // lexicalMode: see lexical/lexical-mode.ts
  return testAny(cancelVerbs, message) && testAny(planningReferenceMarker, message)
}

/**
 * The free (no LLM call) starting point for a template-seeded draft: the template's own skeleton,
 * mapped onto `PlanTaskRecord`'s shape (title becomes the initial description; risk_level carries
 * over) exactly the way `createPlanRecord` always has. `draftPlanRevision`'s system prompt already
 * treats its `currentTasks` argument as freely revisable (add/remove/reorder/reword), so feeding
 * it this skeleton — rather than a separate strict `buildPlanFromTemplate` personalization call —
 * is what gives P3's seeded draft the freedom its Scope calls for, in the one call `draftTurn`
 * already makes for a fresh entry, not two.
 */
function seedFromTemplate(templateName: string): { tasks: PlanTaskRecord[]; successCriteria: string } {
  const template = loadTemplate(templateName)
  const tasks: PlanTaskRecord[] = template.tasks.map((t) => ({
    id: t.id,
    description: t.title,
    depends_on: t.depends_on,
    status: 'PENDING',
    riskLevel: t.risk_level,
  }))
  return { tasks, successCriteria: template.success_criteria }
}

/**
 * Owns plan mode's P1 exclusive drafting loop: while `AssistantSession.getPlanModeState(sessionId)`
 * is `active`, `assistant.ts`'s runTurn routes every message here instead of TurnInterpreter's
 * normal classify/tool-loop pipeline (INV-30 — no tool other than this call itself executes for
 * that session while drafting is active). Two designed exits: an explicit cancel/abort phrase
 * (handled entirely here), and P2's approval response once a draft is staged for
 * `awaiting_approval` (handed off to `PlanApprovalService.stageAndRespond` below the moment a
 * revision's `readyForApproval` is true — resolved via `turn(message, { planApprovalId,
 * planDecision })`, checked earlier in `assistant.ts`'s runTurn than this drafting path at all).
 *
 * The drafting call itself (plan-drafting.ts's draftPlanRevision) has no tool access of its own —
 * P3 grounds a from-scratch draft by running a separate, bounded read_file/list_directory
 * investigation walk first (see the `seed?.grounded` branch in `draftTurn` below) and feeding its
 * findings in as extra context, rather than giving the drafting call itself live tool-calling.
 * P3 also wired the automatic judgment-based trigger this class was previously waiting on:
 * `assistant.ts`'s runTurn now calls `session.enterPlanMode` and routes into `draftTurn` (with a
 * `PlanDraftSeed`) the moment `classifyTurnIntent` reports `matchedPlanTemplate !== null ||
 * needsMultiStepPlan` and no plan is already active — `PersonalAssistant.enterPlanMode` remains
 * available as a direct entry point too (tests, a future `/plan` command), unchanged.
 */
export class PlanDraftingService {
  /** The drafting loop itself is the shared plan_drafting_loop part; this class supplies Chat's stores, wording and model calls. */
  private readonly loop: PlanDraftingLoop<AssistantTurnResult, AskQuestion>

  constructor(
    planService: PlanService,
    session: AssistantSession,
    llmClient: ILLMClient,
    model: () => string | undefined,
    planApproval: PlanApprovalService,
    onTrace: ((event: TraceEvent) => void) | undefined,
    // Optional: only needed for P3's grounded from-scratch seeding. Absent means no grounding.
    agentLoop?: Pick<AgentLoop, 'runSupervisorInvestigation'>,
    // P8 — only needed to stage/resolve a nested ask-question exchange mid-draft. Absent: a question cannot be staged.
    memory?: MemoryAdapter,
  ) {
    this.loop = createPlanDraftingLoop<PlanRecord, AssistantTurnResult, AskQuestion>({
      plans: {
        load: (sessionId) => planService.loadPlanRecord(sessionId),
        save: (sessionId, plan) => planService.savePlan(sessionId, plan),
        createDraft: (templateName) => planService.createDraftPlanRecord(templateName),
        abandon: (sessionId, plan) => planService.abandonPlan(sessionId, plan),
      },
      session: session.asPort(),
      asks: memory,
      results: {
        answered: (reply, planStatus) => (planStatus
          ? { status: 'ok', reply, riskLevel: 'LOW', harnessSkipped: true, planStatus }
          : { status: 'ok', reply, riskLevel: 'LOW', harnessSkipped: true }),
        staleAsk: () => ({ status: 'ok', reply: 'That question is no longer pending — nothing to resolve.' }),
        askAgain: (reason, id, questions) => ({ status: 'needs_clarification', reply: null, reason, pendingClarificationId: id, questions, riskLevel: 'LOW' }),
        askStaged: (id, questions) => ({ status: 'needs_clarification', reply: null, riskLevel: 'LOW', pendingClarificationId: id, questions }),
        noReply: () => ({ status: 'ok', reply: null, riskLevel: 'LOW', harnessSkipped: true }),
      },
      texts: {
        couldNotUpdate: "I couldn't update the plan draft from that — could you rephrase, or say \"cancel plan\" to stop drafting?",
        alreadyAwaitingApproval: 'This plan is already staged for approval — respond to the approval prompt, or say "cancel plan" to discard it, before drafting further.',
        stopped: 'Stopped drafting — the plan was discarded. Nothing was run.',
        graphInvalid: (errors) =>
          `Before I can stage this for approval, the task list has a structural problem: ${errors.join('; ')}. ` +
          'Could you clarify how these tasks should relate, or should I fix the dependencies myself?',
      },
      isCancel: isCancelPlanningPhrase,
      seedFromTemplate,
      draft: ({ userMessage, draft, groundingContext, onUsage }) =>
        draftPlanRevision(llmClient, userMessage, draft.tasks as PlanTaskRecord[], draft.successCriteria, draft.rationale as string, model(), onUsage, groundingContext),
      // Reuses the Trajectory Supervisor's bounded read_file/list_directory walk rather than a new search engine.
      ground: agentLoop
        ? (question) => agentLoop.runSupervisorInvestigation({ question, suggested_tools: ['read_file', 'list_directory'], budget: 8 }, { riskHint: 'LOW' })
        : undefined,
      verify: (plan, onUsage) => verifyPlanDraft(llmClient, plan.tasks, plan.successCriteria, plan.rationale, model(), onUsage),
      stageForApproval: (sessionId, key, plan, userMessage) => planApproval.stageAndRespond(sessionId, key, plan, userMessage),
      checkAnswer: (questions, answer) => validateAskResponse(questions, answer as AskResponse),
      formatAnswer: (questions, answer) => formatAskResponse(questions, answer as AskResponse),
      batchOf: (question) => makeQuestionsBatch([question]),
      newId: () => crypto.randomUUID(),
      now: () => new Date().toISOString(),
      onPlanUpdated: (templateName) => onTrace?.({ kind: 'plan_updated', templateName, completionPct: 0 }),
      onAsk: (question) => onTrace?.({ kind: 'escalation', reason: `plan_ask: ${question}` }),
    })
  }

  /** Peeked by `assistant.ts`'s runTurn to tell a nested plan-drafting ask (P8) from AskClarificationService's harness-resume path (Q2): the two staging stores are independent. */
  isPendingAsk(id: string): Promise<boolean> {
    return this.loop.isPendingAsk(id)
  }

  /** Resolves a nested plan-drafting ask by id; fail-closed like Q2 (no answer, or one that does not fit the staged questions, stays `needs_clarification`). */
  resolvePendingAsk(
    sessionId: string,
    transcriptKey: string,
    pendingAskId: string,
    response: AskResponse | undefined,
    onUsage: (usage: TokenUsage) => void,
  ): Promise<AssistantTurnResult> {
    return this.loop.resolvePendingAsk(sessionId, transcriptKey, pendingAskId, response, onUsage)
  }

  draftTurn(
    sessionId: string,
    transcriptKey: string,
    userMessage: string,
    onUsage: (usage: TokenUsage) => void,
    seed?: PlanDraftSeed,
    // The GoalThread this draft belongs to; forwarded only to the plan-mode lock calls (plan storage stays session-global). Undefined keeps the session-global behaviour.
    threadId?: string,
  ): Promise<PlanDraftOutcome> {
    return this.loop.draftTurn(sessionId, transcriptKey, userMessage, onUsage, seed, threadId)
  }
}
