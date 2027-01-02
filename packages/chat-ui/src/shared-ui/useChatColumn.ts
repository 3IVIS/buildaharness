import { t, english } from '../messages/helpers'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { chatModeBox, chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import type { ChatLine, ChatPaneProps, WorkProgress } from './ChatPane'
import { dropDraft, readDraft, useDraft, writeDraft } from './drafts'
import { pageLeaving } from './page-leaving'
import { readableError } from './safe-storage'

export interface ChatReply {
  text: string
  model?: string
  usage?: string
  /** The thread the reply belongs to when the job moved the screen elsewhere (a new item was added). */
  thread?: string
  /** A button under the reply. */
  action?: ChatLine['action']
  /** Nothing was done with the message: it goes back into the box, to be sent again. */
  again?: boolean
}

export interface ChatTurn {
  mode: ChatModeId
  signal: AbortSignal
  /** Shows a checklist as the working line until the job ends. */
  progress: (label: string, plan: { steps: readonly string[] }) => void
}

export interface ChatColumnOptions {
  /** Answers one message. The signal aborts when Stop is pressed; nothing returned adds no line. */
  send: (message: string, turn: ChatTurn) => Promise<ChatReply | undefined | null>
  model: string
  suggestions: string[]
  onModel: (model: string) => void
  /** What the conversation is about, such as the open item's id: each has its own lines. */
  thread?: string
  /** The chosen mode, when the host keeps it; otherwise the column does, starting at Auto. */
  mode?: ChatModeId
  onMode?: (mode: ChatModeId) => void
  /** The app's own wording of the mode box; a mode with no label is not offered. */
  modeLabels?: Partial<Record<ChatModeId, string>>
  modeHints?: Partial<Record<ChatModeId, string>>
  emptyText?: string
  inputPlaceholder?: string
  /** Said once a job has gone on a while (see `WorkProgress.longNote`). */
  longNote?: string
  /**
   * Names the column (its screen). A named column outlives the screen: what was typed, a running job and its reply are all there when
   * the screen is opened again. Left out, it lasts as long as the screen.
   */
  name?: string
  /** Where the lines are kept between visits; left out, they last as long as the screen. */
  kept?: { load: () => Promise<ChatLine[] | undefined>; save: (lines: ChatLine[]) => void }
  /** The same for a column with a conversation for each thread. */
  keptThreads?: { load: () => Promise<Record<string, ChatLine[]> | undefined>; save: (threads: Record<string, ChatLine[]>) => void }
}

/** How many of the newest lines are kept between visits. */
const KEPT_LINES = 200

const MODE_LABELS: Record<ChatModeId, string> = {
  get auto() { return t('modeAuto') },
  get answer() { return t('modeAnswer') },
  get suggest() { return t('modeSuggest') },
  get change() { return t('modeMakeChanges') },
}

export type ChatColumnProps = Omit<ChatPaneProps, 'shown' | 'onClose' | 'className'>

/** A column's conversation and its running job, kept outside the screen that shows it. */
interface Session {
  threads: Record<string, ChatLine[]>
  busy: boolean
  progress: WorkProgress | null
  running?: AbortController
  nextId: number
  /** The kept lines were read: nothing is saved before that, so a reload never loses them. */
  read: boolean
  loading?: boolean
  save?: (threads: Record<string, ChatLine[]>) => void
  listeners: Set<() => void>
  version: number
}
const sessions = new Map<string, Session>()
const newSession = (): Session => ({ threads: {}, busy: false, progress: null, nextId: 1, read: false, listeners: new Set(), version: 0 })
function sessionOf(name: string): Session {
  let s = sessions.get(name)
  if (!s) sessions.set(name, (s = newSession()))
  return s
}
function publish(s: Session, change: Partial<Session>): void {
  Object.assign(s, change)
  s.version += 1
  if (change.threads && s.read && Object.keys(s.threads).length > 0) s.save?.(s.threads)
  s.listeners.forEach((l) => l())
}

/** Forgets the columns held: all data was deleted, or (in tests) another screen starts. */
export function resetChatSessions(name?: string): void {
  for (const [key, s] of sessions) {
    if (name !== undefined && key !== name) continue
    s.running?.abort()
    s.save = undefined
    sessions.delete(key)
  }
}

const RUNNING = 'running:'
export const CUT_SHORT = english.interrupted
export const cutShort = (): string => t('interrupted')

/** Notes that a job asked for in this chat is running, so that a page closed under it can say so. `at` is the thread it was asked in. */
export const markRunning = (name: string, at = ''): void => writeDraft(RUNNING + name, at, '\u0000')
/** The job ended. Not when it "ended" only because the page is going: then the note stays for the next visit. */
export function endRunning(name: string): void {
  if (!pageLeaving()) dropDraft(RUNNING + name)
}
/** The thread of a job the last page was closed under, told once. */
export function takeCutShort(name: string): string | undefined {
  const cut = readDraft<string>(RUNNING + name)
  if (cut) dropDraft(RUNNING + name)
  return cut?.value
}

/** The chat column's state for a screen with no chat of its own: the lines, the message box, the mode, one turn at a time and Stop. */
export function useChatColumn(o: ChatColumnOptions): ChatColumnProps & {
  /** A job started by a button rather than a message: the same one-at-a-time, Stop, progress and error lines. `said` is shown as the person's line first. */
  act: (job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>, said?: string) => Promise<void>
  /** Sends a message written somewhere else on the screen, as if typed here. */
  say: (message: string) => void
} {
  const own = useId()
  const name = o.name ?? `column${own}`
  const session = sessionOf(name)
  useSyncExternalStore((l) => { session.listeners.add(l); return () => void session.listeners.delete(l) }, () => session.version)
  const thread = o.thread ?? ''
  const lines = useMemo(() => session.threads[thread] ?? [], [session.threads, thread])
  const current = useRef(thread)
  current.current = thread
  const composer = useDraft(`composer:${name}`, '', { memoryOnly: o.name === undefined })
  const input = composer.value
  const setInput = composer.set
  const [ownMode, setOwnMode] = useState<ChatModeId>('auto')
  const mode = o.mode ?? ownMode
  const setMode = (m: ChatModeId): void => {
    setOwnMode(m)
    o.onMode?.(m)
  }
  // What is kept is the thread the column opened with; a column that switches threads keeps only that one.
  const keptThread = useRef(thread)
  session.save = (threads) => {
    if (o.keptThreads) o.keptThreads.save(Object.fromEntries(Object.entries(threads).map(([to, said]) => [to, said.slice(-KEPT_LINES)])))
    else if (o.kept && threads[keptThread.current]?.length) o.kept.save(threads[keptThread.current]!.slice(-KEPT_LINES))
  }

  const add = (line: Omit<ChatLine, 'id'>, to: string): void => {
    const id = session.nextId++
    publish(session, { threads: { ...session.threads, [to]: [...(session.threads[to] ?? []), { ...line, id }] } })
  }

  // Earlier lines go above anything said while they were being read.
  useEffect(() => {
    if (session.read || session.loading) return
    session.loading = true
    const load = o.keptThreads
      ? o.keptThreads.load()
      : o.kept?.load().then((before) => (before ? { [keptThread.current]: before } : undefined))
    const merge = (before: Record<string, ChatLine[]> | undefined): void => {
      // Ids of this visit are moved above the kept ones.
      const top = Math.max(0, ...Object.values(before ?? {}).flat().map((l) => l.id))
      session.nextId += top
      const merged: Record<string, ChatLine[]> = { ...before }
      for (const [to, said] of Object.entries(session.threads)) merged[to] = [...(merged[to] ?? []), ...said.map((line) => ({ ...line, id: line.id + top }))]
      session.read = true
      publish(session, { threads: merged })
      const cut = session.running ? undefined : takeCutShort(name)
      if (cut !== undefined) add({ from: 'aielia', text: cutShort(), record: true }, cut)
    }
    if (!load) merge(undefined)
    // A read that failed must not count as read: the next save would put this visit's lines in place of the kept ones. Tried again on the next visit.
    else void load.then(merge, (error: unknown) => { console.warn(t('earlierNotRead'), error); session.loading = false })
  }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  async function act(job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>, said?: string, typed = false): Promise<void> {
    if (session.running) return
    if (said) add({ from: 'you', text: said }, current.current)
    const controller = new AbortController()
    session.running = controller
    // a reply goes where it was asked, also when another item was opened meanwhile
    const at = current.current
    if (o.name !== undefined) markRunning(name, at)
    publish(session, { busy: true })
    const show = (label: string, plan: { steps: readonly string[] }): void => publish(session, { progress: { kind: 'answer', plan, label, stage: 0, startedAt: Date.now() } })
    try {
      const reply = await job({ mode, signal: controller.signal, progress: show })
      if (reply) {
        const { thread: moved, again, ...line } = reply
        if (again && typed) giveBack(said)
        add({ from: 'aielia', ...line }, moved ?? at)
      }
    } catch (e) {
      if (typed) giveBack(said)
      add(controller.signal.aborted ? { from: 'aielia', text: t('stoppedReply'), record: true } : { from: 'aielia', text: readableError(e) }, at)
    } finally {
      endRunning(name)
      session.running = undefined
      publish(session, { busy: false, progress: null })
    }
  }

  /** A message that came to nothing is not typed twice: it goes back into the box, unless something else was typed meanwhile. */
  function giveBack(said: string | undefined): void {
    if (said && !readDraft<string>(`composer:${name}`)) setInput(said)
  }

  const { busy } = session
  // Stop takes effect at the job's next step; until then the chat says it was heard, also on a screen opened again meanwhile.
  const progress = session.progress && { ...session.progress, stopping: Boolean(session.running?.signal.aborted), longNote: o.longNote }

  async function send(said?: string): Promise<void> {
    const message = (said ?? input).trim()
    if (!message || session.running) return
    if (said === undefined) setInput('')
    await act((turn) => o.send(message, turn), message, true)
  }

  const box = chatModeBox(o.modeLabels ?? MODE_LABELS, o.modeHints)
  return {
    lines,
    input,
    onInput: setInput,
    busy,
    progress,
    act,
    say: (message) => void send(message),
    onSend: () => void send(),
    onStop: () => {
      session.running?.abort()
      publish(session, {})
    },
    mode: { value: mode, options: box.options, hints: box.hints, onChange: (value) => setMode(chatModeOf(value) ?? 'auto') },
    model: o.model,
    suggestions: o.suggestions,
    onModel: o.onModel,
    emptyText: o.emptyText,
    inputPlaceholder: o.inputPlaceholder,
  }
}
