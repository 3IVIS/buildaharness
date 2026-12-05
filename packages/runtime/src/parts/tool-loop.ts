import type { ChatMessage, ChatOptions, ILLMClient, ToolCallResult, ToolDefinition } from '../llm-client'

/**
 * The generic half of a tool-using chat turn: ask the model, gate each call it proposes, run it, record how it went,
 * feed the result back, and stop with a final answer, a pause for approval, or an escalation. What a tool IS (how it
 * runs, which ones need staging for approval, how a source is quoted) stays with the app and arrives as ports.
 *
 * Moved from Aielia's agent loop (`runToolIterationStep`, `runToolIterations`); behaviour is held by the differential
 * snapshots in packages/aielia/src/agent-loop.differential.test.ts.
 */

/** Sent when the model returns an empty final answer, before the one retry. */
export const EMPTY_REPLY_NUDGE =
  'Your last reply was empty. This check is automatic and is not from the user. Answer the user\'s message now in plain text: if you did work this turn, say what you did and what you found; if the message needs no work, just answer it. Do not call a tool unless something is still unfinished.'

/** Sent when a turn used all its tool steps, before the one tool-less summary call. */
export const OUT_OF_STEPS_NUDGE =
  'You have used all the tool steps available for this turn. Reply now in plain text: say what you did, what worked, and what is still unfinished. Do not call any tool.'

/** The nudge with the user's message quoted, so the model answers that message and not the nudge. */
export function withUserMessage(nudge: string, userMessage: string): string {
  const asked = userMessage.trim().replace(/\s+/g, ' ').slice(0, 400)
  return asked ? `${nudge} The user's message you are answering: "${asked}".` : nudge
}

/**
 * The reply used when the model returns nothing twice in a row: built only from what is on record, so the user
 * never gets an empty message. `actions` is the turn's list of carried-out approved actions.
 */
export function fallbackFinalReply(actions: string[] | undefined): string {
  if (actions && actions.length > 0) {
    return `I carried out the following, but could not produce a written summary: ${actions.join('; ')}. Ask me for details on any of them and I will go through it.`
  }
  return 'I could not produce an answer to that — the model returned an empty reply twice. Please try again or rephrase.'
}

// Some OpenAI-compatible models do not fill the structured tool_calls field even when they mean to call a tool: they
// write their own pseudo-XML (`<tool_call>...`) or a special-token block (`<｜DSML｜tool_calls>`) as plain content. That
// would look like an ordinary final answer and reach the person as raw tags, so it is detected and never shown.
export const UNPARSED_TOOL_CALL_PATTERN = /<tool_call>|<\/?｜[^｜<>]{1,32}｜(?:tool_calls?|invoke|parameter)\b/i

/** True when a reply holds tool-call syntax the client could not turn into a real call. Also for any other call site that takes a model's plain reply at face value. */
export function looksLikeUnparsedToolCall(content: string): boolean {
  return UNPARSED_TOOL_CALL_PATTERN.test(content)
}

const UNPARSED_TOOL_CALL_NUDGE =
  'Your last reply contained unparsed tool-call syntax (a literal "<tool_call>" tag) instead of either a real tool call or a plain-text answer. Do not include any tool-call-like tags in your reply — either call a tool, or answer in plain text.'

/** What the gate says about one proposed call. */
export interface ToolLoopGateDecision {
  decision: 'allow' | 'deny' | 'require_approval'
  reason: string
}

/** A pause the app built for a staged call (needs a person's yes before anything happens). */
export interface PausedResult {
  kind: 'needs_approval'
  pendingActionId: string
  reason: string
}

export type ToolLoopResult<S, P extends PausedResult = PausedResult> =
  | { kind: 'final'; content: string; sources: S[] }
  | { kind: 'escalated'; reason: string }
  | P

/** What the app's staging step made of a response. */
export type StageOutcome<P extends PausedResult> =
  | { kind: 'paused'; result: P }
  /** A staging call refused before anything was staged: the model sees an error and can correct it. */
  | { kind: 'rejected'; call: ToolCallResult; error: unknown }

/** One finished call, as the app records it (Aielia: into the turn's control state). */
export interface ToolLoopOutcome {
  call: ToolCallResult
  ok: boolean
  /** The call worked and answered "no" (a missing file). Left undefined for a rejected staging call. */
  negative?: boolean
  /** The text a summary may quote: the tool result, or for a rejected staging call the error message. */
  text: string
}

export interface ToolLoopHooks {
  /** A call is about to be looked at. */
  step(tool: string, input: Record<string, unknown>): void
  /** The gate refused a call that `step` already announced. */
  denied(tool: string, input: Record<string, unknown>, reason: string): void
  /** A call ran and returned text. The app notes it and keeps its sources. */
  succeeded(call: ToolCallResult, text: string): void
  /** A call threw; `text` is the `Error: ...` result the model will see. */
  failed(call: ToolCallResult, error: unknown, text: string): void
  /** The gate denied the call (nothing ran). */
  refused(call: ToolCallResult): void
  /** A staging call was rejected. */
  stagingRejected(call: ToolCallResult): void
  /** Fold one outcome into the turn's live state. */
  outcome(outcome: ToolLoopOutcome): void
  /** A line for the app's debug log. */
  note(content: string): void
}

export interface ToolLoopStepPorts<S, P extends PausedResult> {
  llm: Pick<ILLMClient, 'callChatStructured' | 'callChat'>
  tools: ToolDefinition[]
  /** Options of the model call that may propose tools (the app puts the model, usage report and any backend gate hooks here). */
  callOptions: ChatOptions
  /** Options of the tool-less call that re-asks the final answer as a stream. */
  streamOptions: ChatOptions
  userMessage: string
  sources: S[]
  onToken?: (token: string) => void
  /** A reply that holds only something the app counts as no answer, with the nudge to send back. */
  recordOnly?: { is(content: string): boolean; nudge: string }
  /** Every nudge this loop sends itself, so a second empty answer after one is final. Default: the empty-reply nudge. */
  ownNudges?: string[]
  /** True for a tool name the app declares (offered or not). A name that is neither declared nor offered is made up. */
  isDeclared(name: string): boolean
  /** The gate for a call of a known tool. Not asked for a made-up name. */
  gate(call: ToolCallResult): ToolLoopGateDecision
  /** Run one call. Throws to report an error; the model gets the message as the result. */
  execute(call: ToolCallResult): Promise<string>
  /** True for an error that means "looked and found nothing" rather than a fault. */
  isNotFound?(error: unknown): boolean
  /** Calls that must stage for approval instead of running, and the adoption of ones a backend staged itself. */
  stage?(response: { content: string; toolCalls: ToolCallResult[] }, messages: ChatMessage[]): Promise<StageOutcome<P> | undefined>
  hooks: ToolLoopHooks
  /** Called after every result is folded in; 'stop' ends the loop at once. */
  onToolResult?: (toolName: string, resultText: string) => 'continue' | 'stop'
}

export type ToolLoopStep<S, P extends PausedResult> =
  | { done: true; result: ToolLoopResult<S, P>; deadEndStopped?: boolean }
  | { done: false; dispatchedAnyToolCall: boolean }

/** How much of a streamed answer is held back while it could still be tool-call markup. */
const HOLD_LIMIT = 64

/**
 * One iteration: one model call and what follows from it. A plain return means another iteration is needed (a nudge was
 * sent, or tool results were folded in); `done` carries the result. `messages` and `ports.sources` are changed in place.
 */
export async function stepToolLoop<S, P extends PausedResult>(
  messages: ChatMessage[],
  dispatchedAnyToolCall: boolean,
  ports: ToolLoopStepPorts<S, P>,
): Promise<ToolLoopStep<S, P>> {
  const { sources, onToken, hooks, userMessage } = ports
  const response = await ports.llm.callChatStructured(messages, ports.tools, ports.callOptions)

  if (!response.toolCalls || response.toolCalls.length === 0) {
    // A reply that is only a forged record line is as empty as a blank one: the line is removed before the person sees it.
    const recordOnly = response.content.trim() !== '' && ports.recordOnly?.is(response.content) === true
    if (response.content.trim() === '' || recordOnly) {
      // An empty completion is not an answer. Ask once more with a nudge; a second empty one ends the loop with an
      // empty final, which the caller replaces with a fallback (fallbackFinalReply).
      const last = messages[messages.length - 1]
      const own = ports.ownNudges ?? [EMPTY_REPLY_NUDGE]
      if (last?.role === 'user' && own.some((n) => last.content.startsWith(n))) {
        hooks.note(`the model returned ${recordOnly ? 'only a forged action record' : 'an empty final reply'} again after a nudge; using a fallback reply`)
        return { done: true, result: { kind: 'final', content: '', sources } }
      }
      hooks.note(recordOnly ? 'the reply was only a forged action record and nothing it listed was run; retrying once with a nudge' : 'the model returned an empty final reply; retrying once with a nudge')
      messages.push({ role: 'user', content: withUserMessage(recordOnly && ports.recordOnly ? ports.recordOnly.nudge : EMPTY_REPLY_NUDGE, userMessage) })
      return { done: false, dispatchedAnyToolCall }
    }
    if (looksLikeUnparsedToolCall(response.content)) {
      // Never shown as if it were an answer: nudge the model to call a tool properly or answer in text, and retry.
      messages.push({ role: 'assistant', content: response.content })
      messages.push({ role: 'user', content: UNPARSED_TOOL_CALL_NUDGE })
      return { done: false, dispatchedAnyToolCall }
    }

    if (!onToken) return { done: true, result: { kind: 'final', content: response.content, sources } }

    if (!dispatchedAnyToolCall) {
      // No tool result was folded into `messages` by this loop (a backend that runs its own tools). Re-asking would
      // replay the question without that context, so the already-grounded content is delivered as it is.
      onToken(response.content)
      return { done: true, result: { kind: 'final', content: response.content, sources } }
    }

    // Re-request the same final answer as a real streamed completion, now that `messages` carries the tool results.
    // The re-request carries no tools, so a model that wanted one can answer with raw tool-call syntax. That must never
    // reach the person: output is held back while it could still be such markup (it starts with '<'), and a streamed
    // answer that turns out to be markup is replaced by the answer the tools-enabled call above already produced.
    let streamed = ''
    let held = ''
    let released = false
    let emitted = 0
    for await (const token of ports.llm.callChat(messages, ports.streamOptions)) {
      streamed += token
      if (released) {
        // Emit only text that cannot be (the start of) tool-call markup: stop at a complete marker, and hold back a
        // trailing '<...' whose tag has not closed yet.
        const marker = UNPARSED_TOOL_CALL_PATTERN.exec(streamed)
        let limit = marker ? marker.index : streamed.length
        const open = streamed.lastIndexOf('<', limit - 1)
        if (!marker && open >= emitted && !streamed.includes('>', open)) limit = open
        if (limit > emitted) {
          onToken(streamed.slice(emitted, limit))
          emitted = limit
        }
        continue
      }
      held += token
      const lead = held.trimStart()
      // Markup is held to the end; anything else starting with '<' is let through once its tag has closed (or it is
      // clearly not a tool-call tag), so ordinary HTML-ish answers still stream.
      const couldBeMarkup = lead.startsWith('<') && (UNPARSED_TOOL_CALL_PATTERN.test(lead) || (!lead.includes('>') && lead.length < HOLD_LIMIT))
      if (lead.length > 0 && !couldBeMarkup) {
        released = true
        onToken(held)
        emitted = held.length
      }
    }
    if (streamed.trim() === '') {
      // The streamed re-ask came back empty; the tools-enabled call above already produced a real answer.
      hooks.note('the streamed final answer was empty; using the answer from the preceding call')
      onToken(response.content)
      return { done: true, result: { kind: 'final', content: response.content, sources } }
    }
    const markup = UNPARSED_TOOL_CALL_PATTERN.exec(streamed)
    if (markup) {
      if (!released) {
        onToken(response.content)
        return { done: true, result: { kind: 'final', content: response.content, sources } }
      }
      // Prose was already shown; keep it, drop the markup that follows.
      streamed = streamed.slice(0, markup.index).trimEnd() || response.content
    } else if (!released && held) {
      onToken(held)
    } else if (released && emitted < streamed.length) {
      onToken(streamed.slice(emitted))
    }
    return { done: true, result: { kind: 'final', content: streamed, sources } }
  }

  // Calls that stage for approval are the app's: it may pause the loop, or reject a call before anything was staged.
  if (ports.stage) {
    const staged = await ports.stage({ content: response.content, toolCalls: response.toolCalls }, messages)
    if (staged?.kind === 'paused') return { done: true, result: staged.result }
    if (staged?.kind === 'rejected') {
      // The tool descriptions promise "rejected immediately": that is a tool error the model sees and can correct,
      // exactly like a failed read, not an exception that ends the turn. Every call in the response gets a result
      // (the provider requires one per call id).
      const detail = staged.error instanceof Error ? staged.error.message : String(staged.error)
      hooks.stagingRejected(staged.call)
      messages.push({ role: 'assistant', content: response.content, toolCalls: response.toolCalls })
      for (const call of response.toolCalls) {
        messages.push({
          role: 'tool',
          content: call.id === staged.call.id ? `Error: ${detail}` : 'Not executed: another tool call in the same reply was rejected. Call this tool again on its own if it is still needed.',
          toolCallId: call.id,
        })
      }
      hooks.outcome({ call: staged.call, ok: false, text: detail })
      return { done: false, dispatchedAnyToolCall: true }
    }
  }

  messages.push({ role: 'assistant', content: response.content, toolCalls: response.toolCalls })
  for (const call of response.toolCalls) {
    hooks.step(call.name, call.input)
    // A name that was never offered and is not a declared tool is a made-up one: nothing can run for it, so it goes back
    // to the model as a tool error instead of asking the person to approve something that does not exist.
    const madeUp = !ports.isDeclared(call.name) && !ports.tools.some((tool) => tool.name === call.name)
    const policy = madeUp ? undefined : ports.gate(call)
    if (policy?.decision === 'deny') {
      hooks.denied(call.name, call.input, policy.reason)
      messages.push({ role: 'tool', content: `Denied by tool policy: ${policy.reason}`, toolCallId: call.id })
      hooks.refused(call)
      continue
    }
    if (policy?.decision === 'require_approval') {
      // A read-only call the gate flags has nothing concrete to stage: the control state is what asks for a person to
      // look at the turn. Surfaced as an escalation rather than a made-up pause with no action behind it.
      return { done: true, result: { kind: 'escalated', reason: policy.reason } }
    }
    let resultText: string
    let toolOk = true
    let toolNegative = false
    try {
      if (madeUp) throw new Error(`Unknown tool: ${call.name}`)
      resultText = await ports.execute(call)
      hooks.succeeded(call, resultText)
    } catch (err) {
      // A rejected path or tool error is reported back to the model as a tool result, not thrown.
      resultText = `Error: ${err instanceof Error ? err.message : String(err)}`
      hooks.failed(call, err, resultText)
      toolNegative = ports.isNotFound?.(err) === true
      toolOk = toolNegative
    }
    hooks.outcome({ call, ok: toolOk, negative: toolNegative, text: resultText })
    messages.push({ role: 'tool', content: resultText, toolCallId: call.id })

    if (ports.onToolResult && ports.onToolResult(call.name, resultText) === 'stop') {
      return { done: true, result: { kind: 'final', content: response.content, sources }, deadEndStopped: true }
    }
  }
  return { done: false, dispatchedAnyToolCall: true }
}

export interface ToolLoopRunOptions<S, P extends PausedResult> {
  messages: ChatMessage[]
  maxIterations: number
  /** One iteration (usually `stepToolLoop` with the app's ports). */
  step(dispatchedAnyToolCall: boolean): Promise<ToolLoopStep<S, P>>
  sources: S[]
  initialDispatched?: boolean
  onToken?: (token: string) => void
  /** Carried-out approved actions of the turn, for the fallback reply. */
  actions?: string[]
  /** The model, for the last tool-less summary call when steps run out. */
  llm: Pick<ILLMClient, 'callChatStructured'>
  summaryOptions: ChatOptions
  /** False for a caller that sets its own stop rule (a batch item): no summary call. */
  summarizeWhenOutOfSteps: boolean
}

/** Replaces an empty final answer (the model returned nothing twice) with fallbackFinalReply, shown through onToken like any answer. */
export function withFallbackReply<S, P extends PausedResult>(result: ToolLoopResult<S, P>, actions: string[] | undefined, onToken?: (token: string) => void): ToolLoopResult<S, P> {
  if (result.kind !== 'final') return result
  if (result.content.trim() !== '') return result
  const content = fallbackFinalReply(actions)
  onToken?.(content)
  return { ...result, content }
}

/** One last model call without tools after the step budget ran out; undefined if it fails or returns nothing. */
export async function summarizeWhenOutOfSteps(
  llm: Pick<ILLMClient, 'callChatStructured'>,
  messages: ChatMessage[],
  options: ChatOptions,
  onToken?: (token: string) => void,
): Promise<string | undefined> {
  try {
    const response = await llm.callChatStructured([...messages, { role: 'user', content: OUT_OF_STEPS_NUDGE }], undefined, options)
    const text = response.content.trim()
    if (text === '') return undefined
    onToken?.(text)
    return text
  } catch {
    return undefined
  }
}

/** The bounded loop: iterate until a result, or until the step budget is used and the last summary (or an escalation) ends it. */
export async function runToolIterations<S, P extends PausedResult>(
  opts: ToolLoopRunOptions<S, P>,
): Promise<{ result: ToolLoopResult<S, P>; iterationsUsed: number; sources: S[]; deadEndStopped?: boolean }> {
  const { sources, maxIterations } = opts
  let dispatchedAnyToolCall = opts.initialDispatched ?? false
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const step = await opts.step(dispatchedAnyToolCall)
    if (step.done) {
      const result = withFallbackReply(step.result, opts.actions, opts.onToken)
      return { result, iterationsUsed: iteration + 1, sources, deadEndStopped: step.deadEndStopped }
    }
    dispatchedAnyToolCall = step.dispatchedAnyToolCall
  }
  // Out of steps: one last call without tools so the person gets what was done and what is unfinished.
  if (opts.summarizeWhenOutOfSteps) {
    const summary = await summarizeWhenOutOfSteps(opts.llm, opts.messages, opts.summaryOptions, opts.onToken)
    if (summary) return { result: { kind: 'final', content: summary, sources }, iterationsUsed: maxIterations, sources }
  }
  return {
    result: { kind: 'escalated', reason: `Tool loop exceeded ${maxIterations} iterations without producing a final answer.` },
    iterationsUsed: maxIterations,
    sources,
  }
}

export interface PauseStore {
  set(key: string, value: unknown): Promise<void>
}

/**
 * When the loop pauses on a staged call it dispatched itself, saves what is needed to keep going after the approval and
 * strips the in-memory `resume` handle from the result the caller sees. Any other result is returned untouched.
 */
export async function persistPausedLoop<R extends { kind: string }, P extends PausedResult & { resume?: unknown }>(
  result: R | P,
  save: { store: PauseStore; key(pendingActionId: string): string; state(resume: NonNullable<P['resume']>): unknown },
): Promise<R | Omit<P, 'resume'>> {
  const paused = result as P
  if (paused.kind !== 'needs_approval' || !paused.resume) return result as R
  const { resume, ...rest } = paused
  await save.store.set(save.key(rest.pendingActionId), save.state(resume as NonNullable<P['resume']>))
  return rest as Omit<P, 'resume'>
}

// ---- the flat loop's wrappers ---------------------------------------------------------------------------------------------

/** The tools offered to the model, in order: each group counts only when its tool context is configured. */
export function toolsFromGroups<T>(groups: ReadonlyArray<readonly [enabled: boolean, tools: readonly T[]]>): T[] {
  return groups.flatMap(([enabled, tools]) => (enabled ? [...tools] : []))
}

/** The conversation a turn starts with: the system prompt, the transcript so far, the user's message. */
export function startLoopMessages(systemPrompt: string, transcript: readonly ChatMessage[], userMessage: string): ChatMessage[] {
  return [{ role: 'system', content: systemPrompt }, ...transcript, { role: 'user', content: userMessage }]
}

/** What a paused flat loop keeps so it can go on after the approval (the stored shape is the app's own, a superset of this). */
export interface PausedLoopSnapshot {
  messages: ChatMessage[]
  iterationsUsed: number
  assistantContent: string
  toolCall: ToolCallResult
}

/** The conversation a resumed loop continues with: the paused one, the assistant message that held the staged call, the call's result. */
export function resumeLoopMessages(state: Pick<PausedLoopSnapshot, 'messages' | 'assistantContent' | 'toolCall'>, toolResultText: string): ChatMessage[] {
  return [
    ...state.messages,
    { role: 'assistant', content: state.assistantContent, toolCalls: [state.toolCall] },
    { role: 'tool', content: toolResultText, toolCallId: state.toolCall.id },
  ]
}

/** The iteration budget a paused loop has left after the approval: never less than one. */
export function remainingIterations(maxSteps: number, iterationsUsed: number): number {
  return Math.max(1, maxSteps - iterationsUsed)
}

/**
 * The per-attempt budget of a harness-driven loop: a fixed headroom below the app's own ceiling, so the tool gate's same-turn
 * deny (a fixed count of failures, not scaled to the ceiling) gets to fire before the budget does. Never below the floor.
 */
export function recoveryIterationBudget(maxSteps: number, headroom: number, floor = 3): number {
  return Math.max(floor, maxSteps - headroom)
}

export interface FlatLoopOutcome<S, P extends PausedResult> {
  result: ToolLoopResult<S, P>
  iterationsUsed: number
  sources: S[]
}

/** A new flat loop: build the conversation, run the iterations, keep the pause (if any). */
export async function runFlatToolLoop<S, P extends PausedResult, R>(ports: {
  systemPrompt: string
  transcript: readonly ChatMessage[]
  userMessage: string
  maxSteps: number
  iterate(messages: ChatMessage[], maxIterations: number): Promise<FlatLoopOutcome<S, P>>
  persist(outcome: FlatLoopOutcome<S, P> & { messages: ChatMessage[]; iterationsUsed: number }): Promise<R>
}): Promise<R> {
  const messages = startLoopMessages(ports.systemPrompt, ports.transcript, ports.userMessage)
  const outcome = await ports.iterate(messages, ports.maxSteps)
  return ports.persist({ ...outcome, messages })
}

/** A flat loop that paused on a staged call, continued after the approval: the iterations used so far carry over. */
export async function resumeFlatToolLoop<S, P extends PausedResult, R>(ports: {
  state: PausedLoopSnapshot
  toolResultText: string
  maxSteps: number
  iterate(messages: ChatMessage[], maxIterations: number): Promise<FlatLoopOutcome<S, P>>
  persist(outcome: FlatLoopOutcome<S, P> & { messages: ChatMessage[]; iterationsUsed: number }): Promise<R>
}): Promise<R> {
  const messages = resumeLoopMessages(ports.state, ports.toolResultText)
  const outcome = await ports.iterate(messages, remainingIterations(ports.maxSteps, ports.state.iterationsUsed))
  return ports.persist({ ...outcome, messages, iterationsUsed: ports.state.iterationsUsed + outcome.iterationsUsed })
}

/** One finished call as the control plane records it: the call key, and a summary that never carries the full (maybe untrusted) text. */
export function toolOutcomeRecord(call: { name: string; input: Record<string, unknown> }, result: { ok: boolean; negative?: boolean; text: string }, quoteChars = 200): {
  toolName: string
  ok: boolean
  negative: boolean | undefined
  callKey: string
  summary: string
} {
  const { name, input } = call
  const { ok, negative, text } = result
  return {
    toolName: name,
    ok,
    negative,
    callKey: `${name}:${JSON.stringify(input)}`,
    summary: negative ? `${name} found nothing: ${text.slice(0, quoteChars)}` : ok ? `${name} succeeded` : `${name} failed: ${text.slice(0, quoteChars)}`,
  }
}
