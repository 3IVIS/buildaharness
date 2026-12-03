// The order of one turn as data. A turn is a list of stages that run in order; each stage is a function of the turn's working state and either
// lets the next stage run or finishes the turn with its result (the early returns of a long turn function). The list, with the points where a
// stage may stop the turn to wait for a person, is plain data a design can hold; the stage functions are the app's, given by name.
import type { ChatMessage, TokenUsage } from '../llm-client'
import { defangUntrustedTags } from './untrusted'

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

// -- what a turn tells the model besides the conversation ---------------------------------------------------------------------------
// The system text of a turn is the app's instructions followed by short blocks that depend on the moment: the facts known about the person, a
// pointer to earlier sessions, the reminders that exist, what memory is doing, the state of a writing task, and the standing instructions the
// person gave. Each block carries its own leading line breaks, so the text is the plain concatenation in the order the design lists them, and a
// block with nothing to say adds nothing (the text is then byte for byte what it was without the block).

/** A heading, one line per item (`bullet` before each), and a closing text; nothing at all when there are no items. `limit` keeps the last N items. */
export function listBlock(params: { lead: string; items: readonly string[]; tail?: string; bullet?: string; limit?: number }): string {
  const items = params.limit === undefined ? params.items : params.items.slice(-params.limit)
  if (items.length === 0) return ''
  return `${params.lead}${items.map((i) => `${params.bullet ?? '- '}${i}`).join('\n')}${params.tail ?? ''}`
}

/** A block that says one thing when a state is on and another (or nothing) when it is off. */
export function flagBlock(on: boolean, texts: { on: string; off?: string }): string {
  return on ? texts.on : (texts.off ?? '')
}

/** The base text followed by each block that has text, in order. */
export function composeSystemText(base: string, blocks: readonly (string | undefined)[]): string {
  return base + blocks.filter((b): b is string => typeof b === 'string' && b !== '').join('')
}

// -- what a conversation keeps between turns ------------------------------------------------------------------------------------------
// The conversation is a list of user and assistant messages. Once it is long (many messages, or many characters) the oldest are folded into one
// summary message and only the latest few stay whole, so a long session keeps fitting in the model's window. The fold is free (each older message cut to
// a preview) unless the app gives a summarizer, which falls back to the free fold when it answers nothing or fails. Only user and assistant text is
// kept (the loop's own tool messages are not), so a cut at any message never separates a tool result from its call.

/** When a conversation is folded and how much stays. Defaults: more than 40 messages or 20000 characters, the latest 10 stay. */
export interface CompactionLimits {
  maxMessages: number
  maxChars: number
  keepRecent: number
  /** The characters kept of each older message in the free fold. */
  previewChars: number
  /** The most characters of the summary; the oldest lines go first. */
  maxSummaryChars: number
}

export const DEFAULT_COMPACTION: CompactionLimits = { maxMessages: 40, maxChars: 20000, keepRecent: 10, previewChars: 200, maxSummaryChars: 8000 }

/** The first line of the summary message. */
export const SUMMARY_HEADER = '[Earlier conversation summary]'

export interface CompactionResult {
  transcript: ChatMessage[]
  compacted: boolean
}

function splitForCompaction(transcript: ChatMessage[], limits: CompactionLimits): { older: ChatMessage[]; recent: ChatMessage[] } | null {
  const chars = transcript.reduce((sum, m) => sum + m.content.length, 0)
  if ((transcript.length <= limits.maxMessages && chars <= limits.maxChars) || transcript.length <= limits.keepRecent) return null
  return { older: transcript.slice(0, transcript.length - limits.keepRecent), recent: transcript.slice(transcript.length - limits.keepRecent) }
}

function foldedSummary(older: ChatMessage[], limits: CompactionLimits): ChatMessage {
  const lines: string[] = []
  for (const m of older) {
    // An earlier summary is already in this form: its lines go over whole instead of being cut to one preview.
    if (m.role === 'assistant' && m.content.startsWith(SUMMARY_HEADER)) lines.push(...m.content.slice(SUMMARY_HEADER.length).split('\n').filter((line) => line !== ''))
    else lines.push(`${m.role}: ${defangUntrustedTags(m.content).slice(0, limits.previewChars)}`)
  }
  let total = lines.reduce((sum, line) => sum + line.length + 1, 0)
  while (total > limits.maxSummaryChars && lines.length > 1) total -= lines.shift()!.length + 1
  return { role: 'assistant', content: `${SUMMARY_HEADER}\n${lines.join('\n')}` }
}

/** The messages a fold would drop right now (the older part), or null when it would not fold: what a flush before the fold should be given. */
export function messagesAboutToBeCompacted(transcript: ChatMessage[], limits: CompactionLimits = DEFAULT_COMPACTION): ChatMessage[] | null {
  return splitForCompaction(transcript, limits)?.older ?? null
}

/** The conversation folded when it is long, else as it is; `compacted` says whether it changed. */
export function compactTranscript(transcript: ChatMessage[], limits: CompactionLimits = DEFAULT_COMPACTION): CompactionResult {
  const split = splitForCompaction(transcript, limits)
  if (!split) return { transcript, compacted: false }
  return { transcript: [foldedSummary(split.older, limits), ...split.recent], compacted: true }
}

/** The same fold, with the older part summarized by `summarize`; a summarizer that answers nothing or throws gives the free fold, so nothing more is lost than without one. */
export async function compactTranscriptSemantic(transcript: ChatMessage[], summarize: (older: ChatMessage[]) => Promise<string | null>, limits: CompactionLimits = DEFAULT_COMPACTION): Promise<CompactionResult> {
  const split = splitForCompaction(transcript, limits)
  if (!split) return { transcript, compacted: false }
  let summary: string | null = null
  try {
    summary = await summarize(split.older)
  } catch {
    /* the free fold */
  }
  const message: ChatMessage = summary ? { role: 'assistant', content: `${SUMMARY_HEADER}\n${defangUntrustedTags(summary)}` } : foldedSummary(split.older, limits)
  return { transcript: [message, ...split.recent], compacted: true }
}
