// The four chat modes of an app where a message can ask for a change, and what a message leads to under each. In Auto the app's model
// reading of the message decides; a forced mode makes no reading call. What the reading's values are, how it is asked and what each
// value leads to are the app's: this part only routes, and it routes to `answer` (which changes nothing) whenever it is not sure.
import { TurnAbortedError } from '../stop'

export const CHAT_MODES = ['auto', 'answer', 'suggest', 'change'] as const
export type ChatModeId = (typeof CHAT_MODES)[number]

/** `apply`: make the change. `propose`: suggest changes to accept. `draft`: write the whole again. `review`: check what there is. `answer`: only talk. */
export type ChatOutcome = 'apply' | 'propose' | 'draft' | 'review' | 'answer'

/** The app's own stored value for a mode, where it differs from the mode's id (stored choices stay readable). */
export type ChatModeValues = Partial<Record<ChatModeId, string>>

const valueOf = (mode: ChatModeId, values?: ChatModeValues): string => values?.[mode] ?? mode

/** The mode a stored or selected value stands for, or nothing for a value the app does not have. */
export function chatModeOf(value: unknown, values?: ChatModeValues): ChatModeId | undefined {
  return CHAT_MODES.find((mode) => valueOf(mode, values) === value)
}

export interface ChatModeBox {
  options: { value: string; label: string }[]
  /** What hovering the box says, by the option's value. */
  hints: Record<string, string>
}

/** The options of a mode box, in the order Auto, Just answer, Suggest, Change. A mode with no label is not offered. Wording is the app's. */
export function chatModeBox(labels: Partial<Record<ChatModeId, string>>, hints: Partial<Record<ChatModeId, string>> = {}, values?: ChatModeValues): ChatModeBox {
  const offered = CHAT_MODES.filter((mode) => labels[mode] !== undefined)
  return {
    options: offered.map((mode) => ({ value: valueOf(mode, values), label: labels[mode] as string })),
    hints: Object.fromEntries(offered.flatMap((mode) => (hints[mode] === undefined ? [] : [[valueOf(mode, values), hints[mode] as string]]))),
  }
}

const FORCED: Record<Exclude<ChatModeId, 'auto'>, ChatOutcome> = { answer: 'answer', suggest: 'propose', change: 'apply' }

export interface ChatRoute<R> {
  outcome: ChatOutcome
  /** The reading behind the outcome; absent in a forced mode and when nothing usable was read. */
  reading?: R
}

export interface ChatRouteRequest<R> {
  mode: ChatModeId
  /**
   * Reads the person's message. Called in Auto only. `undefined` (or a throw) means nothing usable was read, which is an answer;
   * `null` means the message is no longer wanted (the person stopped), which routes nowhere.
   */
  read(): Promise<R | null | undefined>
  /** What a reading leads to. `undefined`, or an unknown value, is an answer. */
  outcomeOf(reading: R): ChatOutcome | undefined
}

const OUTCOMES: readonly ChatOutcome[] = ['apply', 'propose', 'draft', 'review', 'answer']

/** Where one message goes. `null` only when `read` said the message is no longer wanted. A stop thrown by `read` passes through. */
export async function routeChatMode<R>(request: ChatRouteRequest<R>): Promise<ChatRoute<R> | null> {
  if (request.mode !== 'auto') return { outcome: FORCED[request.mode] ?? 'answer' }
  try {
    const reading = await request.read()
    if (reading === null) return null
    if (reading === undefined) return { outcome: 'answer' }
    const outcome = request.outcomeOf(reading)
    return outcome !== undefined && OUTCOMES.includes(outcome) ? { outcome, reading } : { outcome: 'answer' }
  } catch (e) {
    if (e instanceof TurnAbortedError || (e instanceof Error && e.name === 'TurnAbortedError')) throw e
    return { outcome: 'answer' }
  }
}
