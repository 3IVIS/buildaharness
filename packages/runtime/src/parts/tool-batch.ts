import { Budget, validateInvestigationTools } from '@buildaharness/harness'
import type { InvestigationFinding, InvestigationRequestData } from '@buildaharness/harness'
import type { ChatMessage, ChatOptions, ILLMClient } from '../llm-client'
import { mapList } from '../map-list'

/**
 * Batch research and read-only investigation on top of the shared tool loop: one request that names N similar lookup
 * targets is resolved item by item, each in its own bounded sub-loop whose allowance is calibrated on the items before it.
 * What a tool is and how a sub-loop runs stay with the app (ports); the budget arithmetic, the outcome mapping, the
 * synthesis call and the bounded workspace walk are here.
 *
 * Moved from Aielia's agent loop; behaviour is held by agent-loop.differential.test.ts and agent-loop.test.ts.
 */

export const BATCH_PROBE_ITEM_CAP = 10 // generous fixed cap for the probe items, before calibration exists yet
export const BATCH_PER_ITEM_FLOOR = 2 // never project a per-item budget below this
export const BATCH_SLACK_FACTOR = 1.4 // headroom multiplier over the calibrated average
export const BATCH_LARGE_PROJECTION_THRESHOLD = 25 // a projection above this needs confirmation before spending it
export const BATCH_ABSOLUTE_TURN_CEILING = 40 // hard stop regardless of how favourable calibration looks
export const BATCH_DEAD_END_WINDOW = 3 // consecutive dead-end results before an item's sub-loop gives up early

export const INVESTIGATION_WALK_CAP = 20 // hard ceiling on one investigation's tool calls, regardless of the request's budget
export const INVESTIGATION_WALK_MAX_DEPTH = 3 // how many directory levels the workspace walk descends

/** Per-item calibration inputs. */
export interface BatchBudgetState {
  callsPerItemHistory: number[]
  perItemFloor: number
  slackFactor: number
  absoluteTurnCeiling: number
}

/** Drops one min and one max before averaging once there are three samples, so one odd item cannot swing the projection. */
export function trimmedAverage(counts: number[]): number {
  if (counts.length === 0) return 0
  if (counts.length < 3) return counts.reduce((sum, c) => sum + c, 0) / counts.length
  const sorted = [...counts].sort((a, b) => a - b)
  const trimmed = sorted.slice(1, -1)
  return trimmed.reduce((sum, c) => sum + c, 0) / trimmed.length
}

/** Budget for the next item: floored so a cheap item cannot starve the rest, with slack on top of the calibrated average. */
export function nextItemBudget(state: BatchBudgetState): number {
  const average = Math.max(state.perItemFloor, trimmedAverage(state.callsPerItemHistory))
  return Math.ceil(average * state.slackFactor)
}

export type BatchItemStatus = 'found' | 'not_found' | 'truncated_while_productive'

/** One item's outcome from its own sub-loop. */
export interface BatchItemResolution<S = unknown> {
  item: string
  content: string
  callsUsed: number
  exhausted: boolean
  status: BatchItemStatus
  sources: S[]
}

/** The measurement of a batch turn, for tuning the ceiling, floor and slack. */
export interface BatchBudgetTrace {
  itemCount: number
  callsPerItemHistory: number[]
  projectedTotal: number
  totalCallsUsed: number
  perItemOutcomes: { item: string; status: BatchItemStatus; callsUsed: number }[]
}

export function buildBatchBudgetTrace(itemCount: number, projectedTotal: number, resolutions: BatchItemResolution<unknown>[]): BatchBudgetTrace {
  return {
    itemCount,
    callsPerItemHistory: resolutions.map((r) => r.callsUsed),
    projectedTotal,
    totalCallsUsed: resolutions.reduce((sum, r) => sum + r.callsUsed, 0),
    perItemOutcomes: resolutions.map((r) => ({ item: r.item, status: r.status, callsUsed: r.callsUsed })),
  }
}

/** The prompt that scopes a sub-loop to one item of the batch. */
export function batchItemPrompt(item: string, totalItems: number): string {
  return (
    `You are working through one item from a batch research request covering ${totalItems} similar ` +
    `items in total. Find the requested information for just this one item, using the available tools as ` +
    `needed:\n\n"${item}"\n\nAnswer only for this item — a separate pass handles the others. Be concise and ` +
    'ground your answer in what the tools actually returned; say plainly if nothing could be found.'
  )
}

/**
 * The stop rule of one item's sub-loop: after every tool result, 'stop' once the last `window` results of the tracked tools
 * were all dead ends. State is local to the returned function, so it is never shared across items.
 */
export function deadEndStopRule(
  isTracked: (toolName: string) => boolean,
  isDeadEnd: (toolName: string, resultText: string) => boolean,
  window: number = BATCH_DEAD_END_WINDOW,
): (toolName: string, resultText: string) => 'continue' | 'stop' {
  const yields: boolean[] = []
  return (toolName, resultText) => {
    if (!isTracked(toolName)) return 'continue'
    yields.push(isDeadEnd(toolName, resultText))
    const trailing = yields.slice(-window)
    return trailing.length === window && trailing.every(Boolean) ? 'stop' : 'continue'
  }
}

/** What a sub-loop ended with, as far as mapping it to a resolution needs. */
export type BatchSubLoopResult<S> = { kind: string; content?: string; sources?: S[]; reason?: string }

/** Turns a sub-loop's result into the item's resolution (found, not found, or truncated while still productive). */
export function resolutionFromSubLoop<S>(
  item: string,
  outcome: { result: BatchSubLoopResult<S>; iterationsUsed: number; deadEndStopped?: boolean },
  window: number = BATCH_DEAD_END_WINDOW,
): BatchItemResolution<S> {
  const { result, iterationsUsed, deadEndStopped } = outcome
  if (deadEndStopped) {
    const sources = result.kind === 'final' ? (result.sources ?? []) : []
    return {
      item,
      content:
        `No results found for "${item}" after ${window} consecutive unproductive searches — ` +
        "treating as not found rather than continuing to spend this item's budget.",
      callsUsed: iterationsUsed,
      exhausted: false,
      status: 'not_found',
      sources,
    }
  }
  if (result.kind === 'final') {
    return { item, content: result.content ?? '', callsUsed: iterationsUsed, exhausted: false, status: 'found', sources: result.sources ?? [] }
  }
  if (result.kind === 'escalated') {
    // The budget ran out without the dead-end window tripping: the item was still turning up relevant content.
    return { item, content: `(Could not resolve within budget: ${result.reason})`, callsUsed: iterationsUsed, exhausted: true, status: 'truncated_while_productive', sources: [] }
  }
  // A call that needs approval has no per-item place to route its prompt: reported as unresolved, never applied unreviewed.
  return { item, content: `(Could not resolve — this item's tool call needs approval: ${result.reason})`, callsUsed: iterationsUsed, exhausted: true, status: 'not_found', sources: [] }
}

/** How many items a batch probes first: three items probe one, so at least one stays unprobed; more probe two. */
export function batchProbeCount(itemCount: number): number {
  return itemCount === 3 ? 1 : 2
}

/** The projection from the probes' real cost, and whether it is large enough to need the person's confirmation first. */
export function projectBatch(probes: BatchItemResolution<unknown>[], remainingCount: number): { projectedTotal: number; needsConfirmation: boolean } {
  const callsPerItem = Math.max(BATCH_PER_ITEM_FLOOR, trimmedAverage(probes.map((r) => r.callsUsed)))
  const projectedTotal = callsPerItem * remainingCount * BATCH_SLACK_FACTOR
  return { projectedTotal, needsConfirmation: remainingCount > 0 && projectedTotal > BATCH_LARGE_PROJECTION_THRESHOLD }
}

/** The confirmation question for a large projection. */
export function batchConfirmationReason(projectedTotal: number, remainingCount: number): string {
  return (
    `This looks like it'll take ~${Math.ceil(projectedTotal)} more searches to cover the remaining ` +
    `${remainingCount} item(s) — continue, or should I do a quick pass first?`
  )
}

/**
 * Resolves every remaining item in its own sub-loop, one at a time, recalibrating each item's allowance on the ones before it
 * and stopping once the turn-wide ceiling is spent. Returns every resolution so far (probed + new) and the items never attempted.
 */
export async function resolveRemainingBatchItems<S>(
  probedResults: BatchItemResolution<S>[],
  remainingItems: string[],
  resolveItem: (item: string, budget: number, allItems: string[]) => Promise<BatchItemResolution<S>>,
): Promise<{ resolutions: BatchItemResolution<S>[]; notAttempted: string[] }> {
  const resolutions: BatchItemResolution<S>[] = [...probedResults]
  const budgetState: BatchBudgetState = {
    callsPerItemHistory: probedResults.map((r) => r.callsUsed),
    perItemFloor: BATCH_PER_ITEM_FLOOR,
    slackFactor: BATCH_SLACK_FACTOR,
    absoluteTurnCeiling: BATCH_ABSOLUTE_TURN_CEILING,
  }
  // Turn-wide ceiling on the generic Budget (calls only), same isExhausted()/consume() shape as the Python RecoveryBudget.
  const turnBudget = new Budget({ maxCalls: BATCH_ABSOLUTE_TURN_CEILING }).consume({
    calls: budgetState.callsPerItemHistory.reduce((sum, c) => sum + c, 0),
  })
  const allItems = [...probedResults.map((r) => r.item), ...remainingItems]

  // One item at a time (each item's allowance is calibrated on the ones before it); an item that throws fails the turn.
  // Nothing is reserved up front: what an item really spent is charged when it finishes.
  await mapList<string, BatchItemResolution<S>>(
    remainingItems,
    {
      onItemError: 'throw',
      budget: { budget: turnBudget, reserve: () => ({}), charge: (o) => ({ calls: o.status === 'done' ? o.value.callsUsed : 0 }) },
    },
    async (item, _index, context) => {
      const budget = Math.max(1, Math.min(nextItemBudget(budgetState), context.budget!.remaining('calls')))
      const resolution = await resolveItem(item, budget, allItems)
      resolutions.push(resolution)
      budgetState.callsPerItemHistory.push(resolution.callsUsed)
      return resolution
    },
  )

  const notAttempted = remainingItems.slice(resolutions.length - probedResults.length)
  return { resolutions, notAttempted }
}

/**
 * One final reply from every item's findings. Items never attempted are appended as a plain list rather than trusted to the
 * model's prose, so none can be dropped from the summary.
 */
export async function synthesizeBatchReply(
  llm: Pick<ILLMClient, 'callChat'>,
  params: {
    userMessage: string
    systemPrompt: string
    resolutions: BatchItemResolution<unknown>[]
    notAttempted: string[]
    options: ChatOptions
    onToken?: (token: string) => void
  },
): Promise<string> {
  const { userMessage, systemPrompt, resolutions, notAttempted, options, onToken } = params
  const findingsBlock = resolutions.map((r) => `### ${r.item}\n${r.content}`).join('\n\n')
  const notAttemptedNote =
    notAttempted.length > 0
      ? `\n\nThe following items were not attempted this turn (ran out of room) and are appended to the reply ` +
        `separately — do not mention them yourself: ${notAttempted.join(', ')}`
      : ''
  const synthesisPrompt =
    `The user's original batch research request: "${userMessage}"\n\n` +
    `Per-item findings gathered so far:\n${findingsBlock}${notAttemptedNote}\n\n` +
    "Write one well-organized reply covering every item above. For any item whose findings couldn't be " +
    'resolved, say so plainly — never invent or guess a value.'

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }, { role: 'user', content: synthesisPrompt }]
  let finalContent = ''
  for await (const token of llm.callChat(messages, options)) {
    finalContent += token
    onToken?.(token)
  }

  if (notAttempted.length === 0) return finalContent
  const guaranteedNotAttempted = `\n\nNot yet checked this turn (ran out of room): ${notAttempted.join(', ')}`
  onToken?.(guaranteedNotAttempted)
  return finalContent + guaranteedNotAttempted
}

export interface InvestigationPorts {
  /** Runs one tool call and returns its text; may throw. The app's dispatch. */
  call(tool: string, input: Record<string, unknown>, question: string): Promise<string>
  /** Whether the app has the tool configured at all (web search needs web tools; the file walk needs file tools). */
  has(tool: 'web_search' | 'list_reminders' | 'file'): boolean
  /** The gate for one tool; false skips it (an investigation never prompts). */
  allowed(tool: string): boolean
  /** Told when a call errored (reason given), for trace. */
  onError?(tool: string, message: string): void
}

/**
 * A bounded, strictly read-only investigation: single-shot web search and reminder listing built from the question alone, then
 * a bounded breadth-first read of the workspace. Its own budget; a throwing or empty call is skipped, never propagated.
 */
export async function runInvestigation(req: InvestigationRequestData, ports: InvestigationPorts): Promise<InvestigationFinding[]> {
  const { allowed } = validateInvestigationTools(req.suggested_tools)
  const question = String(req.question ?? '').trim()
  if (!question) return []

  // Budget is immutable: consume() returns a new instance. Shared across every branch below.
  let budget = new Budget({ maxCalls: Math.max(0, Math.min(req.budget ?? 5, INVESTIGATION_WALK_CAP)) })
  const findings: InvestigationFinding[] = []

  const call = async (tool: string, input: Record<string, unknown>): Promise<string> => {
    budget = budget.consume({ calls: 1 })
    try {
      return (await ports.call(tool, input, question)).trim()
    } catch (err) {
      ports.onError?.(tool, err instanceof Error ? err.message : String(err))
      return ''
    }
  }

  for (const tool of allowed) {
    if (budget.isExhausted()) break
    if (tool === 'web_search' && ports.has('web_search') && ports.allowed('web_search')) {
      const text = await call('web_search', { query: question })
      if (text) findings.push({ content: text.slice(0, 800), tool, reliability: 'MEDIUM' })
    } else if (tool === 'list_reminders' && ports.allowed('list_reminders')) {
      const text = await call('list_reminders', {})
      if (text) findings.push({ content: text.slice(0, 800), tool, reliability: 'MEDIUM' })
    }
  }

  // The question rarely names a path, so a bounded breadth-first read of the workspace is how a file-lookup stall gets its
  // missing fact. A directory listing cannot tell a file from a subdirectory, so each entry is tried as a file first.
  const wantsFiles = allowed.includes('read_file') || allowed.includes('list_directory')
  if (wantsFiles && ports.has('file') && ports.allowed('list_directory') && ports.allowed('read_file')) {
    const queue: Array<{ path: string; depth: number }> = [{ path: '.', depth: 0 }]
    const seen = new Set<string>(['.'])
    while (queue.length > 0 && !budget.isExhausted()) {
      const { path, depth } = queue.shift()!
      const listing = await call('list_directory', { path })
      if (!listing) continue
      for (const name of listing.split('\n').map((s) => s.trim()).filter(Boolean)) {
        if (budget.isExhausted()) break
        const child = path === '.' ? name : `${path}/${name}`
        if (seen.has(child)) continue
        seen.add(child)
        const content = await call('read_file', { path: child })
        if (content) {
          findings.push({ content: `${child}:\n${content}`.slice(0, 800), tool: 'read_file', reliability: 'MEDIUM' })
        } else if (depth + 1 < INVESTIGATION_WALK_MAX_DEPTH) {
          queue.push({ path: child, depth: depth + 1 })
        }
      }
    }
  }

  return findings
}

// ---- the batch wrappers ---------------------------------------------------------------------------------------------------

/**
 * One batch item in its own bounded sub-loop: the single-item prompt, a fresh dead-end window (never shared across items, so a
 * hard item cannot stop an easier one behind it), the sub-loop run under the item's budget, and its result as the item's resolution.
 */
export async function resolveBatchItemLoop<S>(ports: {
  item: string
  budget: number
  allItems: string[]
  systemPrompt: string
  /** Which tools' results count towards the dead-end window, and whether a result is a dead end. */
  deadEnd: { isTracked(tool: string): boolean; isDeadEnd(tool: string, resultText: string): boolean; window?: number }
  /** Run the ordinary loop over these messages for at most `budget` iterations, stopping when `stopRule` says so. */
  run(messages: ChatMessage[], budget: number, itemPrompt: string, stopRule: (tool: string, resultText: string) => 'continue' | 'stop'): Promise<{ result: BatchSubLoopResult<S>; iterationsUsed: number; deadEndStopped?: boolean }>
}): Promise<BatchItemResolution<S>> {
  const itemPrompt = batchItemPrompt(ports.item, ports.allItems.length)
  const messages: ChatMessage[] = [
    { role: 'system', content: ports.systemPrompt },
    { role: 'user', content: itemPrompt },
  ]
  const stopRule = deadEndStopRule(ports.deadEnd.isTracked, ports.deadEnd.isDeadEnd, ports.deadEnd.window)
  const outcome = await ports.run(messages, ports.budget, itemPrompt, stopRule)
  return resolutionFromSubLoop<S>(ports.item, outcome, ports.deadEnd.window)
}

/** What a batch turn returns: a pause for the person's yes on a large projection, or the one final reply. */
export type BatchLoopResult<S> =
  | { kind: 'needs_approval'; reason: string; pendingActionId: string; pendingActionKind: 'batch' }
  | { kind: 'final'; content: string; sources: S[]; batchBudget: BatchBudgetTrace }

/**
 * The gated batch entry point: probe the first items (keeping one unprobed), calibrate the per-item budget on their real cost, then
 * either pause for confirmation (a large projection; the probed results are stored, not discarded) or resolve the rest and write
 * the one reply. The one-loop proposer (parts.harness_proposer) walks the same phases one per main-loop iteration.
 */
export async function runBatchLoop<S, R extends BatchItemResolution<S>>(ports: {
  items: string[]
  resolveItem(item: string, budget: number, allItems: string[]): Promise<R>
  resolveRemaining(probed: R[], remaining: string[]): Promise<{ resolutions: R[]; notAttempted: string[] }>
  synthesize(resolutions: R[], notAttempted: string[]): Promise<string>
  storeConfirmation(state: { probedResults: R[]; remainingItems: string[]; projectedTotal: number }): Promise<string>
  probeItemCap?: number
}): Promise<BatchLoopResult<S>> {
  const { items } = ports
  const probeCount = batchProbeCount(items.length)
  const remainingItems = items.slice(probeCount)
  const probeResolutions: R[] = []
  for (const item of items.slice(0, probeCount)) probeResolutions.push(await ports.resolveItem(item, ports.probeItemCap ?? BATCH_PROBE_ITEM_CAP, items))
  const { projectedTotal, needsConfirmation } = projectBatch(probeResolutions, remainingItems.length)
  if (needsConfirmation) {
    const pendingActionId = await ports.storeConfirmation({ probedResults: probeResolutions, remainingItems, projectedTotal })
    return { kind: 'needs_approval', reason: batchConfirmationReason(projectedTotal, remainingItems.length), pendingActionId, pendingActionKind: 'batch' }
  }
  const { resolutions, notAttempted } = await ports.resolveRemaining(probeResolutions, remainingItems)
  const content = await ports.synthesize(resolutions, notAttempted)
  return { kind: 'final', content, sources: resolutions.flatMap((r) => r.sources), batchBudget: buildBatchBudgetTrace(items.length, projectedTotal, resolutions) }
}
