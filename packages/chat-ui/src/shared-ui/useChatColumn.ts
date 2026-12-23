import { useEffect, useRef, useState } from 'react'
import { chatModeBox, chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import type { ChatLine, ChatPaneProps, WorkProgress } from './ChatPane'

export interface ChatReply {
  text: string
  model?: string
  usage?: string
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
}

/** How many of the newest lines are kept between visits. */
const KEPT_LINES = 200

const MODE_LABELS: Record<ChatModeId, string> = { auto: 'Auto (from your message)', answer: 'Just answer', suggest: 'Suggest changes', change: 'Make changes' }

export type ChatColumnProps = Omit<ChatPaneProps, 'shown' | 'onClose' | 'className'>

/** The chat column's state for a screen with no chat of its own: the lines, the message box, the mode, one turn at a time and Stop. */
export function useChatColumn(o: ChatColumnOptions): ChatColumnProps & {
  /** A job started by a button rather than a message: the same one-at-a-time, Stop, progress and error lines. `said` is shown as the person's line first. */
  act: (job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>, said?: string) => Promise<void>
} {
  const [lines, setLines] = useState<ChatLine[]>([])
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
  const add = (line: Omit<ChatLine, 'id'>): void => {
    const id = nextId.current++
    setLines((l) => [...l, { ...line, id }])
  }

  // Earlier lines go above anything said while they were being read; nothing is saved before that, so a reload never loses them.
  const [read, setRead] = useState(!o.kept)
  const kept = useRef(o.kept)
  useEffect(() => {
    if (!kept.current) return
    let live = true
    void kept.current.load().catch(() => undefined).then((before) => {
      if (!live) return
      if (before?.length) {
        // Ids of this visit are moved above the kept ones.
        const top = Math.max(...before.map((l) => l.id))
        setLines((l) => [...before, ...l.map((line) => ({ ...line, id: line.id + top }))])
        nextId.current += top
      }
      setRead(true)
    })
    return () => { live = false }
  }, [])
  useEffect(() => {
    if (read && lines.length > 0) kept.current?.save(lines.slice(-KEPT_LINES))
  }, [read, lines])

  async function act(job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>, said?: string): Promise<void> {
    if (running.current) return
    if (said) add({ from: 'you', text: said })
    const controller = new AbortController()
    running.current = controller
    setBusy(true)
    const show = (label: string, plan: { steps: readonly string[] }): void => setProgress({ kind: 'answer', plan, label, stage: 0, startedAt: Date.now() })
    try {
      const reply = await job({ mode, signal: controller.signal, progress: show })
      if (reply) add({ from: 'aielia', ...reply })
    } catch (e) {
      add(controller.signal.aborted ? { from: 'aielia', text: 'Stopped.', record: true } : { from: 'aielia', text: e instanceof Error ? e.message : String(e) })
    } finally {
      running.current = null
      setBusy(false)
      setProgress(null)
    }
  }

  async function send(): Promise<void> {
    const message = input.trim()
    if (!message || running.current) return
    setInput('')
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
