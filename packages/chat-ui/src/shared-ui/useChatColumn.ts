import { useEffect, useMemo, useRef, useState } from 'react'
import { chatModeBox, chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import type { ChatLine, ChatPaneProps, WorkProgress } from './ChatPane'

export interface ChatReply {
  text: string
  model?: string
  usage?: string
  /** The thread the reply belongs to when the job moved the screen elsewhere (a new item was added). */
  thread?: string
  /** A button under the reply. */
  action?: ChatLine['action']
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
  /** Where the lines are kept between visits; left out, they last as long as the screen. */
  kept?: { load: () => Promise<ChatLine[] | undefined>; save: (lines: ChatLine[]) => void }
  /** The same for a column with a conversation for each thread. */
  keptThreads?: { load: () => Promise<Record<string, ChatLine[]> | undefined>; save: (threads: Record<string, ChatLine[]>) => void }
}

/** How many of the newest lines are kept between visits. */
const KEPT_LINES = 200

const MODE_LABELS: Record<ChatModeId, string> = { auto: 'Auto (from your message)', answer: 'Just answer', suggest: 'Suggest changes', change: 'Make changes' }

export type ChatColumnProps = Omit<ChatPaneProps, 'shown' | 'onClose' | 'className'>

/** The chat column's state for a screen with no chat of its own: the lines, the message box, the mode, one turn at a time and Stop. */
export function useChatColumn(o: ChatColumnOptions): ChatColumnProps & {
  /** A job started by a button rather than a message: the same one-at-a-time, Stop, progress and error lines. `said` is shown as the person's line first. */
  act: (job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>, said?: string) => Promise<void>
  /** Sends a message written somewhere else on the screen, as if typed here. */
  say: (message: string) => void
} {
  const [threads, setThreads] = useState<Record<string, ChatLine[]>>({})
  const thread = o.thread ?? ''
  const lines = useMemo(() => threads[thread] ?? [], [threads, thread])
  const current = useRef(thread)
  current.current = thread
  const [input, setInput] = useState('')
  const [ownMode, setOwnMode] = useState<ChatModeId>('auto')
  const mode = o.mode ?? ownMode
  const setMode = (m: ChatModeId): void => {
    setOwnMode(m)
    o.onMode?.(m)
  }
  const [progress, setProgress] = useState<WorkProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef<AbortController | null>(null)
  const nextId = useRef(1)
  const add = (line: Omit<ChatLine, 'id'>, to: string): void => {
    const id = nextId.current++
    setThreads((all) => ({ ...all, [to]: [...(all[to] ?? []), { ...line, id }] }))
  }

  // Earlier lines go above anything said while they were being read; nothing is saved before that, so a reload never loses them.
  const [read, setRead] = useState(!o.kept && !o.keptThreads)
  const kept = useRef(o.kept)
  // What is kept is the thread the column opened with; a column that switches threads keeps only that one.
  const keptThread = useRef(thread)
  const keptThreads = useRef(o.keptThreads)
  useEffect(() => {
    if (!keptThreads.current) return
    let live = true
    void keptThreads.current.load().catch(() => undefined).then((before) => {
      if (!live) return
      // Ids of this visit are moved above the kept ones.
      const top = Math.max(0, ...Object.values(before ?? {}).flat().map((l) => l.id))
      nextId.current += top
      setThreads((all) => {
        const merged: Record<string, ChatLine[]> = { ...before }
        for (const [to, said] of Object.entries(all)) merged[to] = [...(merged[to] ?? []), ...said.map((line) => ({ ...line, id: line.id + top }))]
        return merged
      })
      setRead(true)
    })
    return () => { live = false }
  }, [])
  useEffect(() => {
    if (read && Object.keys(threads).length > 0) keptThreads.current?.save(Object.fromEntries(Object.entries(threads).map(([to, said]) => [to, said.slice(-KEPT_LINES)])))
  }, [read, threads])
  useEffect(() => {
    if (!kept.current) return
    let live = true
    void kept.current.load().catch(() => undefined).then((before) => {
      if (!live) return
      if (before?.length) {
        // Ids of this visit are moved above the kept ones.
        const top = Math.max(...before.map((l) => l.id))
        setThreads((all) => ({ ...all, [keptThread.current]: [...before, ...(all[keptThread.current] ?? []).map((line) => ({ ...line, id: line.id + top }))] }))
        nextId.current += top
      }
      setRead(true)
    })
    return () => { live = false }
  }, [])
  useEffect(() => {
    if (read && lines.length > 0 && thread === keptThread.current) kept.current?.save(lines.slice(-KEPT_LINES))
  }, [read, lines, thread])

  async function act(job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>, said?: string): Promise<void> {
    if (running.current) return
    if (said) add({ from: 'you', text: said }, current.current)
    const controller = new AbortController()
    running.current = controller
    // a reply goes where it was asked, also when another item was opened meanwhile
    const at = current.current
    setBusy(true)
    const show = (label: string, plan: { steps: readonly string[] }): void => setProgress({ kind: 'answer', plan, label, stage: 0, startedAt: Date.now() })
    try {
      const reply = await job({ mode, signal: controller.signal, progress: show })
      if (reply) {
        const { thread: moved, ...line } = reply
        add({ from: 'aielia', ...line }, moved ?? at)
      }
    } catch (e) {
      add(controller.signal.aborted ? { from: 'aielia', text: 'Stopped.', record: true } : { from: 'aielia', text: e instanceof Error ? e.message : String(e) }, at)
    } finally {
      running.current = null
      setBusy(false)
      setProgress(null)
    }
  }

  async function send(said?: string): Promise<void> {
    const message = (said ?? input).trim()
    if (!message || running.current) return
    if (said === undefined) setInput('')
    await act((turn) => o.send(message, turn), message)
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
    onStop: () => running.current?.abort(),
    mode: { value: mode, options: box.options, hints: box.hints, onChange: (value) => setMode(chatModeOf(value) ?? 'auto') },
    model: o.model,
    suggestions: o.suggestions,
    onModel: o.onModel,
    emptyText: o.emptyText,
    inputPlaceholder: o.inputPlaceholder,
  }
}
