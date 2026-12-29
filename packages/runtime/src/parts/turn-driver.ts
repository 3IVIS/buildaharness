/**
 * The turn driver of a line-based surface (a terminal REPL, a scripted run): what happens between a typed line and the
 * text shown, decided over ports.
 *
 * It holds the sequencing of one turn (begin, run, branch on the status), the prompting loops for a staged action, a
 * message-level approval, a whole-plan approval and the typed clarification questions, the recording of a finished turn,
 * the streamed-or-whole reply text, and the dispatch glue (quit word, next-step pick, command lookup, busy flag, the
 * steering backstop, the queued-message notice). The surface supplies what it must: reading and writing (`say`, `write`,
 * the three asks), the assistant call (`runTurn`), progress drawing, the approval memory, and the app's wording and
 * presentation of a result. Nothing here reads a stream, writes to a process, or knows the app's trace, source, plan or
 * usage types: they are type parameters or ports.
 *
 * Pure over its ports: no node:* and no DOM imports.
 */
import {
  approvalChoices,
  approvalOutcome,
  beginPlanDecision,
  beginTurn,
  initialClarification,
  noteNoTrace,
  parsePlanEdits,
  PLAN_EDIT_QUESTIONS,
  planApprovalBlock,
  planDecisionForKey,
  plainTurnText,
  recordTurnResult,
  resolvePlanCommand,
  stagePlanApproval,
  stepClarification,
  streamedTurnTail,
  turnFooter,
  withFreeText,
  withNote,
  type ClarificationQuestionLike,
  type PlanDecisionKey,
  type PlanEditsPayload,
  type PlanSnapshotLike,
  type SessionState,
  type TurnHintsLike,
  type TurnResultLike,
} from './session-handlers'
import { orderedOptions, type QuestionDraft } from './ask-answers'

/** One choice of an approval selector: `key` is typed and is what the selector resolves with; the safe choice goes last. */
export interface DriverSelectOption {
  key: string
  label: string
}

/** What a turn result carries that the driver branches on. The app's own result type fits. */
export interface DriverResult extends TurnResultLike<any, any, any, any, any> {
  status: string
  reason?: string | undefined
  reply: string | null
  riskLevel?: string | undefined
  pendingActionId?: string | undefined
  pendingActionKind?: string | undefined
  pendingClarificationId?: string | undefined
  questions?: (ClarificationQuestionLike & { header?: string })[] | undefined
  planApprovalId?: string | undefined
  planApproval?: PlanSnapshotLike | undefined
}

/** What the driver hands the assistant call besides the message: the resume ids and the three live callbacks. */
export interface DriverTurnRequest<Progress, Step> {
  approved: boolean
  pendingActionId: string | undefined
  pendingClarificationId: string | undefined
  clarificationAnswer: { answers: unknown[] } | undefined
  planApprovalId: string | undefined
  planDecision: PlanDecisionKey | undefined
  planEdits: PlanEditsPayload | undefined
  onProgress(progress: Progress): void
  onToken(token: string): void
  onToolStep(step: Step): void
}

/** How a finished result is shown (the app's `presentTurnResult`): a reply with its hints, an escalation, or something else. */
export interface DriverPresentation {
  kind: string
  /** A reply's hints (sources, plan, notices, next steps). */
  hints?: TurnHintsLike & { nextSteps?: unknown }
  /** An escalation's reason. */
  reason?: string
  noTraceReason?: string
}

/** The app's wording of the no-trace reasons and the labels of its approval prompts. */
export interface DriverWording {
  noTrace: {
    fastPath: string
    stagedAction(kindLabel: string, resolution?: 'approved' | 'declined'): string
    messageApproval(resolution?: 'approved' | 'declined'): string
    planApproval(resolution?: 'approved' | 'declined', pendingHint?: string): string
  }
  approvalLabels(kind: string | undefined): { kindLabel: string; promptText: string }
  /** The three choices every approval prompt offers; "No" last. */
  approvalOptions: DriverSelectOption[]
  /** The "don't ask again" choice (key `a`) worded for what it would cover. */
  rememberLabel?(scope: unknown): string
  /** The choices of a staged whole-plan approval; "Decline" last. */
  planApprovalOptions: DriverSelectOption[]
  defaultApprovalReason: string
  defaultClarificationReason: string
  missingPlanApprovalIdReason: string
}

/** The approvals the user said not to ask about again this session. */
export interface DriverApprovalMemory<Scope> {
  covers(scope: Scope | undefined): boolean
  remember(scope: Scope | undefined): void
}

/** What a driver needs from the surface. */
export interface TurnDriverPorts<R extends DriverResult, Progress extends { planTasks?: unknown }, Step, Scope, Next> {
  session: SessionState<any, any, any, any, any, any, any>
  wording: DriverWording
  /** One line of text, control characters already removed by the surface. */
  say(text: string): void
  /** Text with no line end, as it streams; `sanitize` is applied to model text before it is written. */
  write(text: string): void
  sanitize(text: string): string
  askSelect(question: string, options: DriverSelectOption[]): Promise<string>
  askLine(question: string): Promise<string>
  /** True once the input stream is gone, so a blank answer will never change. */
  inputUnavailable(): boolean
  /** The assistant call; the driver supplies the ids and callbacks in `request`. */
  runTurn(message: string, request: DriverTurnRequest<Progress, Step>): Promise<R>
  /** Draws one progress update (a line the next one overwrites) and removes it. */
  showProgress(progress: Progress): void
  clearProgress(): void
  /** Live plan task statuses of a running turn, forwarded to an open plan pane. */
  planProgress?(tasks: NonNullable<Progress['planTasks']>): void
  /** Shows one tool step as its own line (clearing the progress line first). */
  showToolStep(step: Step): void
  approvalMemory: DriverApprovalMemory<Scope>
  /** The scope a staged action asks to be remembered by. */
  actionScope(pendingActionId: string): Promise<Scope | undefined>
  /** The scope a message-level approval may be remembered by, or none when that risk level never is. */
  messageScope(riskLevel: string | undefined, message: string): Scope | undefined
  recordDeclinedRequest(message: string, reason: string): Promise<void>
  present(result: R): DriverPresentation
  price(usage: any): any
  formatNextSteps(steps: Next): string
  /** The text of a failed turn, as shown (the app's classification and wording of the error). */
  errorText(err: unknown): string
}

/** The words a typed clarification prints; supplied so an app can reword them without a second copy of the loop. */
const CLARIFY_PROMPT = 'clarify> '

/** The loops of one turn over the ports. */
export interface TurnDriver<R extends DriverResult, Next> {
  handleTurn(
    message: string,
    approved?: boolean,
    pendingActionId?: string,
    pendingClarificationId?: string,
    clarificationAnswer?: { answers: unknown[] },
    planApprovalId?: string,
    planDecision?: PlanDecisionKey,
    planEdits?: PlanEditsPayload,
  ): Promise<void>
  handleClarification(result: R): Promise<void>
  printPlanApproval(snapshot: PlanSnapshotLike): void
  promptPlanEdits(snapshot: PlanSnapshotLike): Promise<PlanEditsPayload>
  /** `/plan approve|trust|edit|decline`: resolves the plan stashed by the `needs_plan_approval` branch and re-enters the turn with the same message. */
  handlePlanApprovalCommand(sub: 'approve' | 'trust' | 'edit' | 'decline'): Promise<void>
  /** The next-step options the last full turn offered; consumed by the next line. */
  nextSteps(): Next | undefined
}

export function createTurnDriver<R extends DriverResult, Progress extends { planTasks?: unknown }, Step, Scope, Next>(
  ports: TurnDriverPorts<R, Progress, Step, Scope, Next>,
  planMarker: string,
  /** `'decline'` when nothing can answer a question: the clarification is shown as plain text and left. */
  nonInteractiveDecline: boolean,
): TurnDriver<R, Next> & { setNextSteps(next: Next | undefined): void } {
  const { session, say, wording } = ports
  let lastNextSteps: Next | undefined

  function printClarificationQuestion(question: NonNullable<R['questions']>[number], draft: QuestionDraft, index: number, total: number): void {
    const options = orderedOptions(question)
    const allowFreeText = question.allowFreeText !== false
    say('')
    if (question.header) say(`[${question.header}]`)
    if (total > 1) say(`Question ${index + 1} of ${total}`)
    say(question.question)
    options.forEach((option, i) => {
      const n = i + 1
      const picked = draft.selectedLabels.includes(option.label) ? '✓' : ' '
      const recommended = option.recommended ? ' (recommended)' : ''
      say(`  [${picked}] ${n}) ${option.label}${recommended}`)
      if (option.description) say(`        ${option.description}`)
      if ((option as { preview?: string }).preview) say(`        preview: ${(option as { preview?: string }).preview}`)
    })
    if (draft.editText) say(`  note: ${draft.editText}`)
    if (draft.freeText) say(`  other: ${draft.freeText}`)
    const commands = [
      options.length > 0 ? (question.allowMultiple ? '<n>/t<n> toggle option' : '<n> select option') : undefined,
      options.length > 0 ? 'e<n> add a note to a selected option' : undefined,
      allowFreeText ? 'o other (free text)' : undefined,
      total > 1 ? 'b back, n next' : undefined,
      's submit',
    ].filter((c): c is string => c !== undefined)
    say(`  (${commands.join(' | ')})`)
  }

  /** Text-mode clarification: a self-contained prompt loop over `result.questions`, then the paused turn resumes by id with the assembled answer. */
  async function handleClarification(result: R): Promise<void> {
    const questions = result.questions ?? []
    const pendingClarificationId = result.pendingClarificationId
    if (questions.length === 0 || !pendingClarificationId) {
      session.lastTrace = undefined
      const unanswerable = ports.present(result)
      session.lastNoTraceReason = unanswerable.noTraceReason
      say(`\n[needs clarification] ${unanswerable.kind === 'escalation' ? unanswerable.reason : wording.defaultClarificationReason}\n`)
      return
    }

    // A piped/scripted run has no one to answer: the plain-text escalation copy, never a read of closed input.
    if (nonInteractiveDecline) {
      say(`\n[non-interactive mode: auto-declining — ASSISTANT_NON_INTERACTIVE_APPROVAL=decline]`)
      say(`\n[needs clarification] ${result.reason ?? 'This request needs clarification.'}`)
      for (const q of questions) say(`  - ${q.question}`)
      say('')
      session.lastTrace = undefined
      session.lastNoTraceReason = 'No harness trace — the last turn needed clarification and was auto-declined (non-interactive mode) before the harness resumed.'
      return
    }

    say(`\n[needs clarification] ${questions.length} question${questions.length === 1 ? '' : 's'} to answer.`)
    let state = initialClarification(questions)

    while (true) {
      const question = questions[state.index]!
      printClarificationQuestion(question, state.drafts.get(question.id)!, state.index, questions.length)
      const token = (await ports.askLine(CLARIFY_PROMPT)).trim()
      // The input stream is gone (EOF / Ctrl+D): every further read would come back blank forever, so stop asking.
      if (ports.inputUnavailable()) {
        say('\n[no input available — leaving the clarification unanswered]\n')
        session.lastTrace = undefined
        session.lastNoTraceReason = 'No harness trace — the last turn needed clarification and input closed before it was answered.'
        return
      }
      const step = stepClarification(questions, state, token)
      if (step.kind === 'submit') {
        await handleTurn('', false, undefined, pendingClarificationId, { answers: step.answers })
        return
      }
      if (step.kind === 'ask_other') {
        const folded = withFreeText(questions, step.state, await ports.askLine('Other — type your own answer: '))
        if (folded.text) say(folded.text)
        state = folded.state
        continue
      }
      if (step.kind === 'ask_note') {
        state = withNote(questions, step.state, await ports.askLine('Note: '))
        continue
      }
      if (step.text) say(step.text)
      state = step.state
    }
  }

  function printPlanApproval(snapshot: PlanSnapshotLike): void {
    say(planApprovalBlock(snapshot, planMarker))
  }

  /** Reads the "approve with edits" answers; unknown task ids are dropped with a note. */
  async function promptPlanEdits(snapshot: PlanSnapshotLike): Promise<PlanEditsPayload> {
    const cancelRaw = await ports.askLine(PLAN_EDIT_QUESTIONS.cancel)
    const editRaw = await ports.askLine(PLAN_EDIT_QUESTIONS.edit)
    const { edits, ignoredNote } = parsePlanEdits(snapshot, cancelRaw, editRaw)
    if (ignoredNote) say(ignoredNote)
    return edits
  }

  async function handlePlanApprovalCommand(sub: 'approve' | 'trust' | 'edit' | 'decline'): Promise<void> {
    const outcome = resolvePlanCommand(session, sub)
    if (outcome.kind !== 'decide') {
      say(outcome.text)
      return
    }
    const { id, message, snapshot, decision, needsEdits } = outcome
    let edits: PlanEditsPayload | undefined
    if (needsEdits && snapshot) {
      printPlanApproval(snapshot)
      edits = await promptPlanEdits(snapshot)
    }
    beginPlanDecision(session, wording.noTrace.planApproval(decision === 'decline' ? 'declined' : 'approved'))
    await handleTurn(message, false, undefined, undefined, undefined, id, decision, edits)
  }

  /** The approval selector, with "don't ask again" honoured: true when the action may go ahead. */
  async function askApproval(question: string, scope: Scope | undefined, announce: string): Promise<boolean> {
    if (ports.approvalMemory.covers(scope)) {
      say(announce)
      return true
    }
    const choices = approvalChoices(wording.approvalOptions, scope !== undefined)
      .map((o) => (o.key === 'a' && wording.rememberLabel ? { ...o, label: wording.rememberLabel(scope) } : o))
    const decision = await ports.askSelect(question, choices)
    const outcome = approvalOutcome(decision, scope !== undefined)
    if (outcome.remember) ports.approvalMemory.remember(scope)
    return outcome.confirmed
  }

  async function handleTurn(
    message: string,
    approved = false,
    pendingActionId?: string,
    pendingClarificationId?: string,
    clarificationAnswer?: { answers: unknown[] },
    planApprovalId?: string,
    planDecision?: PlanDecisionKey,
    planEdits?: PlanEditsPayload,
  ): Promise<void> {
    beginTurn(session)
    // Set only once the first token of a streamed reply arrives; the approval gate and the file-tools loop produce a whole reply with no streaming.
    let streamedAnyTokens = false
    function writeToken(token: string): void {
      if (!streamedAnyTokens) {
        ports.write('\nAielia> ')
        streamedAnyTokens = true
      }
      ports.write(ports.sanitize(token))
    }

    try {
      const result = await ports.runTurn(message, {
        approved,
        pendingActionId,
        pendingClarificationId,
        clarificationAnswer,
        planApprovalId,
        planDecision,
        planEdits,
        // Once streaming has started there is nothing safe to overwrite on the line, so later progress is dropped.
        onProgress: (progress) => {
          if (progress.planTasks) ports.planProgress?.(progress.planTasks as NonNullable<Progress['planTasks']>)
          if (!streamedAnyTokens) ports.showProgress(progress)
        },
        onToken: writeToken,
        onToolStep: (step) => {
          ports.showToolStep(step)
          session.lastTurnToolSteps.push(step)
        },
      })
      // The progress line described a line a leading newline in writeToken already scrolled past; clearing it now would blank the start of the reply.
      if (!streamedAnyTokens) ports.clearProgress()

      // A write/shell tool call gated at the call itself: both a yes and a no re-call the turn (to apply or discard the staged action).
      if (result.status === 'needs_approval' && result.pendingActionId) {
        // 'batch' (a projected-search-count confirmation) has its own label and prompt.
        const { kindLabel, promptText } = wording.approvalLabels(result.pendingActionKind)
        say(`\n[needs approval — ${kindLabel}] ${result.reason}`)
        const scope = await ports.actionScope(result.pendingActionId)
        const confirmed = await askApproval(promptText, scope, `["don't ask again" active this session for this ${kindLabel} — auto-approved]`)
        noteNoTrace(session, wording.noTrace.stagedAction(kindLabel, confirmed ? 'approved' : 'declined'))
        await handleTurn(message, confirmed, result.pendingActionId)
        return
      }

      if (result.status === 'needs_approval') {
        say(`\n[needs approval — ${result.riskLevel}] ${result.reason}`)
        say(`  "${message}"`)
        const scope = ports.messageScope(result.riskLevel, message)
        const confirmed = await askApproval('Proceed?', scope, `["don't ask again" active this session for this request — auto-approved]`)
        if (confirmed) {
          await handleTurn(message, true)
        } else {
          // The last trace is cleared so /why and /layers show this decline, not an earlier finished turn.
          noteNoTrace(session, wording.noTrace.messageApproval('declined'))
          // Recorded here because the outcome is only known here; without it a later "did that happen?" found no trace of the request.
          await ports.recordDeclinedRequest(message, result.reason ?? wording.defaultApprovalReason)
          say('Cancelled.\n')
        }
        return
      }

      if (result.status === 'needs_clarification') {
        await handleClarification(result)
        return
      }

      // The whole-plan approval gate: the same approve / approve-with-edits / approve-trusted / decline choices as the chat window's card.
      if (result.status === 'needs_plan_approval') {
        if (!result.planApprovalId) {
          say(`\n[needs plan approval] ${result.reason ?? wording.missingPlanApprovalIdReason}\n`)
          return
        }
        const id = result.planApprovalId
        const snapshot = result.planApproval
        if (result.reason) say(`\n${result.reason}`)
        if (snapshot) printPlanApproval(snapshot)
        // Stashed so /plan approve|edit|decline can finish the job if the user picks "decide later".
        stagePlanApproval(session, { id, message, snapshot }, wording.noTrace.planApproval(undefined, ' (pending /plan approve|decline|edit)'))
        if (!snapshot) {
          say('Decide with /plan approve or /plan decline.\n')
          return
        }
        const choice = await ports.askSelect('Approve this plan?', wording.planApprovalOptions)
        if (choice === 'd') {
          say('Left pending — /plan to review, /plan approve|edit|decline to decide.\n')
          return
        }
        session.pendingPlanApproval = undefined
        const decision: PlanDecisionKey = planDecisionForKey(choice)
        const edits: PlanEditsPayload | undefined = decision === 'approve_with_edits' ? await promptPlanEdits(snapshot) : undefined
        session.lastNoTraceReason = wording.noTrace.planApproval(decision === 'decline' ? 'declined' : 'approved')
        // The same originating message, so an approve falls through to the ordinary pipeline with the now-active plan.
        await handleTurn(message, false, undefined, undefined, undefined, id, decision, edits)
        return
      }

      if (result.status === 'escalated') {
        const escalation = ports.present(result)
        noteNoTrace(session, escalation.noTraceReason)
        say(`\n[escalated] ${escalation.kind === 'escalation' ? escalation.reason : result.reason}\n`)
        return
      }

      // A finished turn: trace and its absence, sources, plan status and usage go to the record.
      recordTurnResult(session, result, { pendingActionId, fastPathReason: wording.noTrace.fastPath, price: ports.price })
      const shown = ports.present(result)
      // status is 'ok' on this path (every other status returned above), so this is always a reply.
      const hints = shown.kind === 'reply' ? shown.hints ?? {} : {}
      // The turn-end next-step options: a bare 1/2/3 as the very next input runs one.
      lastNextSteps = (hints as { nextSteps?: Next }).nextSteps
      const footer = turnFooter(hints, result.riskLevel, ports.formatNextSteps as (steps: never) => string)
      if (streamedAnyTokens) {
        // The reply is already on screen; onToken never saw a paused note appended afterwards, so the tail still needs writing.
        ports.write(ports.sanitize(streamedTurnTail(footer)))
      } else {
        say(plainTurnText(footer, result.reply))
      }
    } catch (err) {
      // A failed turn must not crash the REPL: report it and keep going.
      ports.clearProgress()
      say(ports.errorText(err))
    }
  }

  return { handleTurn, handleClarification, printPlanApproval, promptPlanEdits, handlePlanApprovalCommand, nextSteps: () => lastNextSteps, setNextSteps: (next) => { lastNextSteps = next } }
}

/** What the line dispatcher needs from the surface. */
export interface LineDispatcherPorts<Steps extends { description: string }[]> {
  /** The slash commands by their first word; a handler gets the remaining words. */
  commands: Record<string, (args: string[]) => void | Promise<void>>
  isQuit(message: string): boolean
  /** Refreshes the conversation's handoff at the session edge; a failure never blocks the exit. */
  endSession(): Promise<void>
  say(text: string): void
  close(): void
  handleTurn(message: string): Promise<void>
  driver: { nextSteps(): Steps | undefined; setNextSteps(next: Steps | undefined): void }
  onTurnBusyChange?(busy: boolean): void
  goalGraphEnabled(): boolean
  steering: { enqueue(message: string): void; poll(): { message: string }[] }
  logQueuedMessage(message: string): void
  /** What to say to a line that looks like a command but is none, so that it is not sent to the model; undefined to send it. */
  unhandled?(message: string): string | undefined
  /** Chains one line onto the surface's one-at-a-time queue. */
  enqueue(message: string): Promise<void>
}

/**
 * The line dispatch of a REPL: one line at a time is a quit word, a pick of the last turn's next-step options, a slash
 * command or a conversational turn; a plain message that arrives while a turn runs is taken into account afterwards
 * instead of waiting in line (when the goal graph is on).
 */
export function createLineDispatcher<Steps extends { description: string }[]>(ports: LineDispatcherPorts<Steps>): {
  dispatchOne(message: string): Promise<void>
  routeMessage(message: string): Promise<void>
  isKnownCommand(message: string): boolean
} {
  let quitting = false
  // True only while a conversational turn is awaited, never while a command handler runs, so a command keeps its queue serialization.
  let turnInProgress = false

  async function dispatchOne(message: string): Promise<void> {
    if (quitting) return
    // The bare word ends the session ("exit strategy for my startup" is still a message).
    if (ports.isQuit(message)) {
      quitting = true
      try { await ports.endSession() } catch { /* a digest failure must never block exit */ }
      ports.say('Exiting.')
      ports.close()
      return
    }
    // A bare 1/2/3 right after a turn's next-step options runs that option; anything else drops them.
    const offered = ports.driver.nextSteps()
    const pick = /^[1-3]$/.test(message) && offered ? offered[Number(message) - 1] : undefined
    ports.driver.setNextSteps(undefined)
    if (pick) {
      ports.say(`  → ${pick.description}`)
      message = pick.description
    }
    const [token, ...args] = message.split(/\s+/)
    // An own-property lookup, so `constructor` never resolves to an inherited function; a picked option is model text, always sent as a message.
    const handler = !pick && Object.hasOwn(ports.commands, token!) ? ports.commands[token!] : undefined
    if (handler) {
      await handler(args)
      return
    }
    const note = pick ? undefined : ports.unhandled?.(message)
    if (note !== undefined) {
      ports.say(note)
      return
    }
    turnInProgress = true
    ports.onTurnBusyChange?.(true)
    try {
      await ports.handleTurn(message)
    } finally {
      turnInProgress = false
      ports.onTurnBusyChange?.(false)
      // The backstop for steering messages the turn did not get around to: dispatched as ordinary follow-up turns, in arrival order.
      if (ports.goalGraphEnabled()) {
        for (const event of ports.steering.poll()) {
          void ports.enqueue(event.message)
        }
      }
    }
  }

  function isKnownCommand(message: string): boolean {
    const [token] = message.split(/\s+/)
    return Object.hasOwn(ports.commands, token!) || ports.isQuit(message) || ports.unhandled?.(message) !== undefined
  }

  function routeMessage(message: string): Promise<void> {
    if (ports.goalGraphEnabled() && turnInProgress && !isKnownCommand(message)) {
      ports.steering.enqueue(message)
      ports.logQueuedMessage(message)
      ports.say('\n[queued — the current turn is still running; this will be taken into account once it finishes]\n')
      return Promise.resolve()
    }
    return ports.enqueue(message)
  }

  return { dispatchOne, routeMessage, isKnownCommand }
}
