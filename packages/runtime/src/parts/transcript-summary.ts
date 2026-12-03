// The summary of the older part of a long conversation: the port a fold calls (`Summarizer`) and one model-written implementation of it.
// The fold itself (which messages are older, what happens when the summary is missing) is `compactTranscriptSemantic` in the turn
// sequencer; this part only writes the text. One bounded call; on any error, an empty or unparseable answer, or an input too large
// for the call it answers null and the fold cuts each message to a preview instead, so a summary can never lose more than that.
import type { ChatMessage, ILLMClient, TokenUsage } from '../llm-client'
import { askModel } from './ask-model'

/** What a fold needs: the text that replaces the older messages, or null for "cut them to previews". */
export type Summarizer = (older: ChatMessage[]) => Promise<string | null>

export const SUMMARY_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string' } },
  required: ['summary'],
}

export const SUMMARY_SYSTEM_PROMPT =
  'You condense the earlier part of a conversation between a user and an assistant so the assistant can keep ' +
  'working from it. You are given JSON with "messages" (oldest first; one may be an earlier "[Earlier conversation ' +
  'summary]" — fold it in, do not repeat it). Respond with JSON only: {"summary": string}. Keep everything a later ' +
  'question could depend on: names, numbers, dates, amounts, decisions and their reasons, constraints and ' +
  'preferences the user stated, what the assistant actually produced or recommended (the content, not just that it ' +
  'did), and anything still open. Keep details from pasted documents or long messages that were discussed or could ' +
  'be asked about. Drop greetings, repetition and filler. Write short plain sentences or bullets, no more than about ' +
  '500 words. Never add anything that is not in the messages. A long message may be shortened in the middle (marked ' +
  '"[... omitted ...]"): say only what you can see.'

const OMISSION_MARKER = '\n[... omitted ...]\n'

/** Keeps the start and the end of a long text and drops the middle (a deliverable runs to thousands of characters; cutting the end made a complete answer look unfinished). */
export function shortenMiddle(text: string, head = 9000, tail = 3000): string {
  if (text.length <= head + tail) return text
  return text.slice(0, head) + OMISSION_MARKER + text.slice(-tail)
}

export interface SummarizerOptions {
  model?: string
  onUsage?: (usage: TokenUsage) => void
  /** How a long message is shortened before it is shown to the model. Default `shortenMiddle`. */
  shorten?: (text: string) => string
  /** More than this after shortening and the input is not one this call can take. Default 80000. */
  maxInputChars?: number
  /** The summary is cut to this. Default 8000. */
  maxSummaryChars?: number
}

/** One bounded model call that condenses `older`. Null on any failure. */
export async function summarizeOlderMessages(older: ChatMessage[], llm: ILLMClient, options: SummarizerOptions = {}): Promise<string | null> {
  if (older.length === 0) return null
  const shorten = options.shorten ?? shortenMiddle
  const messages = older.map((m) => ({ role: m.role, content: shorten(m.content) }))
  if (messages.reduce((sum, m) => sum + m.content.length, 0) > (options.maxInputChars ?? 80_000)) return null
  const cap = options.maxSummaryChars ?? 8_000
  return askModel<string, null>({
    client: llm,
    system: SUMMARY_SYSTEM_PROMPT,
    input: { messages },
    schema: SUMMARY_SCHEMA,
    model: options.model,
    onUsage: options.onUsage,
    read: (parsed) => {
      const { summary } = parsed as { summary?: unknown }
      if (typeof summary !== 'string') return undefined
      const trimmed = summary.trim()
      return trimmed === '' ? undefined : trimmed.slice(0, cap)
    },
    onUnusable: { failOpen: () => null },
  })
}

/** The model-written summariser as the port a fold takes. `options` is read on every call (a model or usage hook that changes applies). */
export function createSemanticSummarizer(llm: ILLMClient, options: () => SummarizerOptions = () => ({})): Summarizer {
  return (older) => summarizeOlderMessages(older, llm, options())
}
