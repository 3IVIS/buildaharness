import type { TokenUsage } from '../llm-client'
import type { PlanDraftState, PlanDraftTurnOf, PlanDraftQuestionBase, PlanTaskRisk } from './plan-drafting'
import type { PlanRecordBase, PlanTaskBase } from './plans'
import type { PlanVerificationOutcome } from './plan-support'
import type { PlanPort, SessionPort } from './turn-ports'

/** The key-value store the nested question is staged in. */
export interface AskStageStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

/** What a fresh draft starts from. */
export interface PlanDraftSeed {
  templateName: string | null
  grounded: boolean
}

/** A drafted plan as the loop reads and writes it. */
export type DraftablePlan = PlanRecordBase<PlanTaskBase & { riskLevel?: PlanTaskRisk }> & { rationale?: string; reviewNotes?: string[]; verifiedAt?: string }

/** The user's wording of a draft's progress, handed back with a reply. */
export interface DraftPlanStatus {
  templateName: string | null
  successCriteria: string
  completionPct: number
  tasks: { id: string; description: string; status: string }[]
}

/**
 * Builds the results the loop hands back. The result type is the app's: the loop only says which case it is.
 * `answered` is a reply with nothing else to do; `staleAsk`, `askAgain`, `askStaged` and `noReply` are the nested-question cases.
 */
export interface PlanDraftResults<R, Q> {
  answered(reply: string, status?: DraftPlanStatus): R
  /** The nested question is gone, or belongs to another session. */
  staleAsk(): R
  /** The answer was missing or did not fit the staged questions. */
  askAgain(reason: string, id: string, questions: Q[]): R
  /** A new question was staged and waits for the user. */
  askStaged(id: string, questions: Q[]): R
  /** The answer led to a draft call that fell through: nothing to say. */
  noReply(): R
}

/** The words the user reads; Chat's wording stays in the app. */
export interface PlanDraftTexts {
  couldNotUpdate: string
  alreadyAwaitingApproval: string
  stopped: string
  graphInvalid(errors: string[]): string
}

/** Ports of the plan-drafting loop: the plan, the session, the staged question, the model calls and the app's own wording and seeds. */
export interface PlanDraftingPorts<P extends DraftablePlan, R, Q extends { question: string } = PlanDraftQuestionBase> {
  plans: PlanPort<P>
  session: SessionPort
  /** Where the nested question is staged. Absent: a question cannot be staged and the draft goes on without it. */
  asks?: AskStageStore
  results: PlanDraftResults<R, Q>
  texts: PlanDraftTexts
  /** Whether the message asks to stop drafting. */
  isCancel?(message: string): boolean
  /** The free starting point for a template-seeded draft. */
  seedFromTemplate(templateName: string): { tasks: P['tasks']; successCriteria: string }
  /** One drafting model call over the running draft. */
  draft(request: { userMessage: string; draft: PlanDraftState; groundingContext?: string; onUsage: (usage: TokenUsage) => void }): Promise<(PlanDraftTurnOf<Q>) | null>
  /** Gathers repo state for a from-scratch draft; absent means no grounding. */
  ground?(question: string): Promise<{ tool: string; content: string }[]>
  /** The check run just before staging for approval. */
  verify(plan: P, onUsage: (usage: TokenUsage) => void): Promise<PlanVerificationOutcome>
  /** Hands the verified plan to the approval step, which also appends the user message. */
  stageForApproval(sessionId: string, transcriptKey: string, plan: P, userMessage: string): Promise<R>
  /** Turns a staged answer into text for the next draft call, or throws when it does not fit the questions. */
  checkAnswer(questions: Q[], answer: unknown): void
  formatAnswer(questions: Q[], answer: unknown): string
  /** Makes a one-question batch. */
  batchOf(question: Q): Q[]
  newId(): string
  now(): string
  onPlanUpdated(templateName: string | null): void
  onAsk(question: string): void
}

interface StagedAsk<Q> {
  questions: Q[]
  sessionId?: string
}

export type DraftOutcome<R> = { fallThrough: true } | R

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Q names the question type the loop stages
export interface PlanDraftingLoop<R, Q> {
  /** True when the id belongs to the nested-question store. */
  isPendingAsk(id: string): Promise<boolean>
  resolvePendingAsk(sessionId: string, transcriptKey: string, id: string, answer: unknown, onUsage: (usage: TokenUsage) => void): Promise<R>
  draftTurn(sessionId: string, transcriptKey: string, userMessage: string, onUsage: (usage: TokenUsage) => void, seed?: PlanDraftSeed, threadId?: string): Promise<DraftOutcome<R>>
}

const askKey = (id: string): string => `plan-ask-pending:${id}`
const askSessionKey = (sessionId: string): string => `plan-ask-session:${sessionId}`

/**
 * Plan mode's exclusive drafting loop: each message revises the running draft with one model call; a draft that is ready is
 * verified and handed to the approval step; a question the model cannot settle is staged and its answer folds into the next call;
 * a cancel phrase discards the draft. A fresh seeded entry whose first draft fails falls through (plan mode is left, nothing stored).
 */
export function createPlanDraftingLoop<P extends DraftablePlan, R, Q extends { question: string } = PlanDraftQuestionBase>(ports: PlanDraftingPorts<P, R, Q>): PlanDraftingLoop<R, Q> {
  const { plans, session, asks, results, texts } = ports

  async function dropStagedAsk(sessionId: string): Promise<void> {
    if (!asks) return
    const id = (await asks.get(askSessionKey(sessionId))) as string | undefined
    if (id) await asks.delete(askKey(id))
    await asks.delete(askSessionKey(sessionId))
  }

  async function sayAndLog(sessionId: string, transcriptKey: string, userMessage: string, reply: string): Promise<void> {
    await session.appendMessage(sessionId, transcriptKey, { role: 'user', content: userMessage })
    await session.appendMessage(sessionId, transcriptKey, { role: 'assistant', content: reply })
  }

  const statusOf = (plan: P): DraftPlanStatus => ({
    templateName: plan.templateName,
    successCriteria: plan.successCriteria,
    completionPct: 0,
    tasks: plan.tasks.map((t) => ({ id: t.id, description: t.description, status: t.status })),
  })

  async function cancelDrafting(sessionId: string, transcriptKey: string, userMessage: string, threadId?: string): Promise<R> {
    const existing = await plans.load(sessionId)
    // A plan staged for approval is discarded too, so a later draft never trips over a stale record.
    if (existing && (existing.mode === 'drafting' || existing.mode === 'awaiting_approval')) await plans.abandon(sessionId, existing)
    await dropStagedAsk(sessionId)
    await session.exitPlanMode(sessionId, threadId)
    await sayAndLog(sessionId, transcriptKey, userMessage, texts.stopped)
    return results.answered(texts.stopped)
  }

  async function stageNestedAsk(sessionId: string, transcriptKey: string, userMessage: string, question: Q): Promise<R> {
    const questions = ports.batchOf(question)
    const id = ports.newId()
    await dropStagedAsk(sessionId)
    await asks!.set(askKey(id), { questions, sessionId } satisfies StagedAsk<Q>)
    await asks!.set(askSessionKey(sessionId), id)
    await session.appendMessage(sessionId, transcriptKey, { role: 'user', content: userMessage })
    ports.onAsk(question.question)
    return results.askStaged(id, questions)
  }

  const loop: PlanDraftingLoop<R, Q> = {
    async isPendingAsk(id) {
      if (!asks) return false
      return (await asks.get(askKey(id))) !== undefined
    },

    async resolvePendingAsk(sessionId, transcriptKey, id, answer, onUsage) {
      const staged = asks ? ((await asks.get(askKey(id))) as StagedAsk<Q> | undefined) : undefined
      if (!staged) return results.staleAsk()
      // A nested question belongs to the session whose draft raised it, so another session's id must not fold an answer into this one's plan.
      if (staged.sessionId !== undefined && staged.sessionId !== sessionId) return results.staleAsk()
      if (!answer) return results.askAgain('No answer was provided.', id, staged.questions)
      try {
        ports.checkAnswer(staged.questions, answer)
      } catch (err) {
        return results.askAgain(err instanceof Error ? err.message : String(err), id, staged.questions)
      }
      await asks!.delete(askKey(id))
      await asks!.delete(askSessionKey(sessionId))
      // No seed: the running draft is reloaded and revised with the answer as the message.
      const outcome = await loop.draftTurn(sessionId, transcriptKey, ports.formatAnswer(staged.questions, answer), onUsage)
      // A fall-through needs a seed and none was passed; the check only keeps the type honest.
      if (typeof outcome === 'object' && outcome !== null && 'fallThrough' in outcome) return results.noReply()
      return outcome as R
    },

    async draftTurn(sessionId, transcriptKey, userMessage, onUsage, seed, threadId) {
      if (ports.isCancel?.(userMessage)) return cancelDrafting(sessionId, transcriptKey, userMessage, threadId)

      const existing = await plans.load(sessionId)
      // A plan staged for approval is not drafting input: the user resolves it with the approval answer, not with more messages.
      if (existing?.mode === 'awaiting_approval') {
        await sayAndLog(sessionId, transcriptKey, userMessage, texts.alreadyAwaitingApproval)
        return results.answered(texts.alreadyAwaitingApproval)
      }
      // A seed only applies to a genuinely fresh draft; once a draft exists every later message is a plain revision.
      const isFreshEntry = !existing || existing.mode !== 'drafting'
      const draft: P =
        isFreshEntry && seed?.templateName
          ? { ...plans.createDraft(seed.templateName), ...ports.seedFromTemplate(seed.templateName) }
          : existing && existing.mode === 'drafting'
            ? existing
            : plans.createDraft(null)

      // A from-scratch draft is grounded in real repo state when the app can gather it; nothing found means the draft goes on from conversation text.
      let groundingContext: string | undefined
      if (isFreshEntry && seed?.grounded && ports.ground) {
        const findings = await ports.ground(userMessage)
        if (findings.length > 0) groundingContext = findings.map((f) => `[${f.tool}] ${f.content}`).join('\n\n')
      }

      const revision = await ports.draft({ userMessage, draft: { tasks: draft.tasks, successCriteria: draft.successCriteria, rationale: draft.rationale }, groundingContext, onUsage })

      if (!revision) {
        // A fresh, auto-triggered entry whose first draft failed leaves plan mode: nothing was stored, so the ordinary pipeline takes the message.
        if (isFreshEntry && seed) {
          await session.exitPlanMode(sessionId, threadId)
          return { fallThrough: true } as const
        }
        await sayAndLog(sessionId, transcriptKey, userMessage, texts.couldNotUpdate)
        return results.answered(texts.couldNotUpdate)
      }

      // A question wins over a revision: only the question is staged (the model echoes the draft unchanged when it asks).
      if (revision.question && asks) return stageNestedAsk(sessionId, transcriptKey, userMessage, revision.question)

      const updated: P = {
        ...draft,
        tasks: revision.tasks.map((t) => ({ id: t.id, description: t.description, depends_on: t.depends_on, status: 'PENDING' as const, riskLevel: t.riskLevel })) as P['tasks'],
        successCriteria: revision.successCriteria,
        rationale: revision.rationale,
        updatedAt: ports.now(),
      }
      await plans.save(sessionId, updated)

      // Every drafted plan passes the approval gate once, whatever its risk.
      if (revision.readyForApproval) {
        // A dependency-graph problem fails fast and is never staged; a failed review call just means no notes.
        const verification = await ports.verify(updated, onUsage)
        if (verification.kind === 'graph_invalid') {
          const reply = texts.graphInvalid(verification.errors)
          await sayAndLog(sessionId, transcriptKey, userMessage, reply)
          ports.onPlanUpdated(updated.templateName)
          return results.answered(reply, statusOf(updated))
        }
        return ports.stageForApproval(sessionId, transcriptKey, { ...updated, reviewNotes: verification.reviewNotes, verifiedAt: verification.verifiedAt }, userMessage)
      }

      await sayAndLog(sessionId, transcriptKey, userMessage, revision.reply)
      ports.onPlanUpdated(updated.templateName)
      return results.answered(revision.reply, statusOf(updated))
    },
  }
  return loop
}
