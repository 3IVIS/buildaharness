import { useEffect, useRef, useState } from 'react'
import { chatModeOf, type ChatModeId, type ILLMClient } from '@buildaharness/runtime'
import type { ChatLine } from './ChatPane'
import { useChatColumn, type ChatColumnOptions } from './useChatColumn'

/** The chat of a screen that changes its own items (Plan, Routines): a proposal waits to be accepted, and it, the lines and the mode are kept. */

export interface ChatMemory {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => unknown
}

/** What a reload must not lose besides the lines: the proposal to accept, the questions a draft asked and the last reply. */
export function useWaiting<P, Q, R = string>(memory: ChatMemory, key: string) {
  const [proposal, setProposalState] = useState<P | undefined>()
  const offered = useRef<P | undefined>(undefined)
  const pending = useRef<Q | undefined>(undefined)
  const lastReply = useRef<R | undefined>(undefined)
  const keep = (): void => void memory.set(key, { proposal: offered.current, pending: pending.current, lastReply: lastReply.current })
  const setProposal = (next: P | undefined): void => {
    offered.current = next
    setProposalState(next)
    keep()
  }
  const read = (): void => void memory.get(key).then((kept) => {
    const waiting = (kept ?? {}) as { proposal?: P | null; pending?: Q | null; lastReply?: R }
    // What this visit already produced is newer than what was kept.
    pending.current ??= waiting.pending ?? undefined
    lastReply.current ??= waiting.lastReply
    if (waiting.proposal && !offered.current) {
      offered.current = waiting.proposal
      setProposalState(waiting.proposal)
    }
  })
  return { proposal, setProposal, offered, pending, lastReply, keep, read }
}

/** The mode box of such a screen. `does` is what each mode does to the app's items, as the rest of the hover sentence. */
export function proposingModes(changeLabel: string, does: Record<ChatModeId, string>): { labels: Record<ChatModeId, string>; hints: Record<ChatModeId, string> } {
  const off = 'Automatic detection is off until you choose Auto again: '
  return {
    labels: { auto: 'Auto', answer: 'Just answer', suggest: 'Suggest changes', change: changeLabel },
    hints: {
      auto: `Auto: Aielia reads each message and decides whether to ${does.auto}. Choosing any other mode turns this detection off.`,
      answer: `${off}every message is only answered and ${does.answer}.`,
      suggest: `${off}${does.suggest}.`,
      change: `${off}${does.change}`,
    },
  }
}

/**
 * A reply the client cannot parse comes out as a SyntaxError, whose words (a position in some JSON) mean nothing to a person and would be
 * shown as they are. Said plainly instead, wherever the job's words put the reason.
 */
export function readableReplies(client: ILLMClient): ILLMClient {
  const plain = (e: unknown): never => {
    throw e instanceof SyntaxError ? new Error('The model sent a reply that could not be read. Try again, or choose another model') : e
  }
  return {
    callChatStructured: (...args) => client.callChatStructured(...args).catch(plain),
    callChatSync: (...args) => client.callChatSync(...args).catch(plain),
    callChat: (...args) => client.callChat(...args),
  }
}

export interface ProposingChatOptions extends Pick<ChatColumnOptions, 'send' | 'model' | 'suggestions' | 'onModel' | 'emptyText' | 'thread' | 'longNote'> {
  name: string
  memory: ChatMemory
  /** Where the lines are kept; with a `thread`, one conversation for each. */
  linesKey: string
  modes: ReturnType<typeof proposingModes>
  /** Where the chosen mode is kept: `now` where it can be read at once, `load` where it cannot. */
  mode: { now?: () => string | null; load?: () => Promise<unknown>; save: (mode: ChatModeId) => unknown }
  /** Reads what waited: on opening, and again when a job ends that another visit of this screen started. */
  readWaiting: () => void
}

export function useProposingChat(o: ProposingChatOptions) {
  const [mode, setMode] = useState<ChatModeId>(() => chatModeOf(o.mode.now?.() ?? 'auto') ?? 'auto')
  useEffect(() => {
    void o.mode.load?.().then((m) => { if (typeof m === 'string') setMode(chatModeOf(m) ?? 'auto') })
  }, [o.memory]) // eslint-disable-line react-hooks/exhaustive-deps

  const [jobRunning, setJobRunning] = useState(false)
  useEffect(() => {
    if (!jobRunning) o.readWaiting()
  }, [o.memory, jobRunning]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = async <T,>(): Promise<T | undefined> => (await o.memory.get(o.linesKey)) as T | undefined
  const save = (kept: unknown): void => void o.memory.set(o.linesKey, kept)
  const column = useChatColumn({
    name: o.name,
    send: o.send,
    ...(o.thread === undefined
      ? { kept: { load: () => load<ChatLine[]>(), save } }
      : { thread: o.thread, keptThreads: { load: () => load<Record<string, ChatLine[]>>(), save } }),
    mode,
    onMode: (m) => {
      setMode(m)
      void o.mode.save(m)
    },
    modeLabels: o.modes.labels,
    modeHints: o.modes.hints,
    model: o.model,
    suggestions: o.suggestions,
    onModel: o.onModel,
    emptyText: o.emptyText,
    inputPlaceholder: 'Message Aielia',
    longNote: o.longNote,
  })
  useEffect(() => setJobRunning(column.busy), [column.busy])
  return column
}
