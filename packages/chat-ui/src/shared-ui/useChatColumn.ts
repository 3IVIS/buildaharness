import { useRef, useState } from 'react'
import { chatModeBox, chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import type { ChatLine, ChatPaneProps } from './ChatPane'

export interface ChatReply {
  text: string
  model?: string
  usage?: string
}

export interface ChatColumnOptions {
  /** Answers one message. The signal aborts when Stop is pressed; nothing returned adds no line. */
  send: (message: string, turn: { mode: ChatModeId; signal: AbortSignal }) => Promise<ChatReply | undefined | null>
  model: string
  suggestions: string[]
  onModel: (model: string) => void
  /** The app's own wording of the mode box; a mode with no label is not offered. */
  modeLabels?: Partial<Record<ChatModeId, string>>
  modeHints?: Partial<Record<ChatModeId, string>>
  emptyText?: string
  inputPlaceholder?: string
}

const MODE_LABELS: Record<ChatModeId, string> = { auto: 'Auto (from your message)', answer: 'Just answer', suggest: 'Suggest changes', change: 'Make changes' }

export type ChatColumnProps = Omit<ChatPaneProps, 'shown' | 'onClose' | 'className'>

/** The chat column's state for a screen with no chat of its own: the lines, the message box, the mode, one turn at a time and Stop. */
export function useChatColumn(o: ChatColumnOptions): ChatColumnProps {
  const [lines, setLines] = useState<ChatLine[]>([])
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<ChatModeId>('auto')
  const [busy, setBusy] = useState(false)
  const running = useRef<AbortController | null>(null)
  const nextId = useRef(1)
  const add = (line: Omit<ChatLine, 'id'>): void => {
    const id = nextId.current++
    setLines((l) => [...l, { ...line, id }])
  }

  async function send(): Promise<void> {
    const message = input.trim()
    if (!message || running.current) return
    const controller = new AbortController()
    running.current = controller
    setBusy(true)
    setInput('')
    add({ from: 'you', text: message })
    try {
      const reply = await o.send(message, { mode, signal: controller.signal })
      if (reply) add({ from: 'aielia', ...reply })
    } catch (e) {
      add(controller.signal.aborted ? { from: 'aielia', text: 'Stopped.', record: true } : { from: 'aielia', text: e instanceof Error ? e.message : String(e) })
    } finally {
      running.current = null
      setBusy(false)
    }
  }

  const box = chatModeBox(o.modeLabels ?? MODE_LABELS, o.modeHints)
  return {
    lines,
    input,
    onInput: setInput,
    busy,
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
