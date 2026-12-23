import { useRef, useState } from 'react'
import { chatModeBox, chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import type { ChatLine, ChatPaneProps, WorkProgress } from './ChatPane'

export interface ChatReply {
  text: string
  model?: string
  usage?: string
  /** The thread the reply belongs to when the job moved the screen elsewhere (a new item was added). */
  thread?: string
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
}

const MODE_LABELS: Record<ChatModeId, string> = { auto: 'Auto (from your message)', answer: 'Just answer', suggest: 'Suggest changes', change: 'Make changes' }

export type ChatColumnProps = Omit<ChatPaneProps, 'shown' | 'onClose' | 'className'>

/** The chat column's state for a screen with no chat of its own: the lines, the message box, the mode, one turn at a time and Stop. */
export function useChatColumn(o: ChatColumnOptions): ChatColumnProps & {
  /** A job started by a button rather than a message: the same one-at-a-time, Stop, progress and error lines. */
  act: (job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>) => Promise<void>
  /** Sends a message written somewhere else on the screen, as if typed here. */
  say: (message: string) => void
} {
  const [threads, setThreads] = useState<Record<string, ChatLine[]>>({})
  const thread = o.thread ?? ''
  const lines = threads[thread] ?? []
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

  async function act(job: (turn: ChatTurn) => Promise<ChatReply | undefined | null>): Promise<void> {
    if (running.current) return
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
    add({ from: 'you', text: message }, current.current)
    await act((turn) => o.send(message, turn))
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
