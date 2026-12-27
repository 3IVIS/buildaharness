import { useEffect, useRef, useState } from 'react'
import { chatModeOf, type ChatModeId, type ILLMClient } from '@buildaharness/runtime'
import type { ChatLine } from './ChatPane'
import { useChatColumn, type ChatColumnOptions } from './useChatColumn'

/** The chat of a screen that changes its own items (Plan, Routines): a proposal waits to be accepted, and it, the lines and the mode are kept. */

export interface ChatMemory {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => unknown
}

/** Writes without waiting; a store that refuses is reported, never left unhandled. */
const keepIn = (memory: ChatMemory, key: string, value: unknown, failed?: () => void): void =>
  void new Promise((done) => done(memory.set(key, value))).catch((error) => {
    console.warn('The chat could not be saved.', error)
    failed?.()
  })

type Field = 'proposal' | 'pending'

/**
 * What a reload must not lose besides the lines: for each item (a plan, a routine) the proposal to accept and the questions a draft asked,
 * each under its own stored key, and the last reply. `open` is the item on screen; `of` says which item a proposal or a question is about.
 */
export function useWaiting<P, Q, R = string>(memory: ChatMemory, key: string, open: string | undefined, of: { proposal: (p: P) => string; pending: (q: Q) => string }) {
  const held = useRef(new Map<string, unknown>())
  const writes = useRef(new Map<string, number>())
  const [, setChanged] = useState(0)
  const lastReply = useRef<R | undefined>(undefined)
  const openId = useRef(open)
  openId.current = open
  const slot = (field: Field, id: string): string => `${key}:${field}:${id}`
  const put = (at: string, value: unknown): void => {
    if (value === undefined) held.current.delete(at)
    else held.current.set(at, value)
    setChanged((n) => n + 1)
  }
  const write = (field: Field, id: string, value: unknown): void => {
    const at = slot(field, id)
    writes.current.set(at, (writes.current.get(at) ?? 0) + 1)
    put(at, value)
    keepIn(memory, at, value ?? null)
  }
  const keep = (): void => keepIn(memory, key, { lastReply: lastReply.current })

  const readSlot = async (field: Field, id: string): Promise<void> => {
    const at = slot(field, id)
    const before = writes.current.get(at)
    const kept = await memory.get(at)
    // What this visit produced while reading is newer than what was kept.
    if (kept && writes.current.get(at) === before && !held.current.has(at)) put(at, kept)
  }
  const read = (): void => void (async () => {
    const old = ((await memory.get(key)) ?? {}) as { proposal?: P | null; pending?: Q | null; lastReply?: R }
    lastReply.current ??= old.lastReply
    // There was once one slot for all items: what still sits in it moves to its item's own.
    if (old.proposal || old.pending) {
      if (old.proposal) write('proposal', of.proposal(old.proposal), old.proposal)
      if (old.pending) write('pending', of.pending(old.pending), old.pending)
      keep()
    }
    const id = openId.current
    if (id !== undefined) await Promise.all([readSlot('proposal', id), readSlot('pending', id)])
  })().catch((error: unknown) => console.warn('What was waiting in the chat could not be read.', error))
  useEffect(read, [memory, open]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    proposalOf: (id: string | undefined): P | undefined => (id === undefined ? undefined : held.current.get(slot('proposal', id)) as P | undefined),
    setProposal: (id: string, next: P | undefined): void => write('proposal', id, next),
    pendingOf: (id: string): Q | undefined => held.current.get(slot('pending', id)) as Q | undefined,
    setPending: (id: string, next: Q | undefined): void => write('pending', id, next),
    /** A removed item takes what waited for it along. */
    forget: (id: string): void => {
      write('proposal', id, undefined)
      write('pending', id, undefined)
    },
    /** All data was deleted: nothing of it stays on screen. */
    reset: (): void => {
      held.current.clear()
      setChanged((n) => n + 1)
    },
    lastReply,
    keep,
    read,
  }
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
  const [notKept, setNotKept] = useState(false)
  const save = (kept: unknown): void => keepIn(o.memory, o.linesKey, kept, () => setNotKept(true))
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
  return { ...column, notKept }
}
