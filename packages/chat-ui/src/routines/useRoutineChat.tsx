import { useEffect, useRef, useState } from 'react'
import { safeStorage } from '../shared-ui/safe-storage'
import { acceptRoutineProposal, redoRoutineChange, runRoutineChatTurn, undoRoutineChange, type Routine, type RoutineChatPort, type RoutineChatTurn, type RoutinePending, type RoutineProposal } from '@buildaharness/aielia'
import { answerText } from '../shared-ui/answer-text'
import type { ChatReply, ChatTurn } from '../shared-ui/useChatColumn'
import { localDay } from '../shared-ui/dates'
import { proposingModes, readableReplies, useProposingChat, useWaiting } from '../shared-ui/useProposingChat'
import { focusLost } from './focus'
import type { RoutinesChat, RoutinesServices } from './routines-services'

const MODE_KEY = 'aielia-routines.chat-mode'
const LINES_KEY = 'routines:chat-lines'
const WAITING_KEY = 'routines:chat-waiting'
type Offered = { thread: string; value: RoutineProposal }
export const NO_MODEL = 'Add your AI key in Settings to chat about your routines.'

const MODES = proposingModes('Change the routine', {
  auto: 'change the routine, propose changes, draft a new one, check it or only answer',
  answer: 'no routine is changed',
  suggest: 'any change is shown first, to accept or discard',
  change: 'changes are made, with undo. A routine that is on, and spend limits, are shown first.',
})

interface Options {
  services: RoutinesServices
  /** The open routine. */
  routine?: Routine
  /** The stored routines may have changed. */
  refresh: () => Promise<void>
  onOpen: (routineId: string) => void
  /** A chat change was made. */
  onApplied: (routineId: string) => void
  /** The screen has a Settings box for the key, so a reply that needs one can offer the way there. */
  canAddKey?: boolean
}

/** The Routines chat column: messages, the change waiting to be accepted, and undo. Nothing here runs, sends or turns anything on. */
export function useRoutineChat({ services, routine, refresh, onOpen, onApplied, canAddKey }: Options) {
  // a paid-for draft and what it left open survive a reload, like the lines; each routine has its own conversation, and what it left open stays with it
  const thread = routine?.id ?? ''
  const waiting = useWaiting<Offered, { thread: string; value: RoutinePending }>(services.chatMemory, WAITING_KEY, thread, { proposal: (p) => p.thread, pending: (q) => q.thread })
  const { setProposal, setPending } = waiting
  const noModel = (): ChatReply => ({ text: NO_MODEL, ...(canAddKey && { action: { id: 'add-key', label: 'Add key' } }) })
  const openId = useRef<string | undefined>(undefined)
  openId.current = routine?.id

  // The port keeps the routine the turn started on, so opening another one meanwhile does not move the change.
  const portFor = (routineId: string | undefined): RoutineChatPort => ({
    store: services.store,
    log: services.log,
    routineId: () => routineId,
    newId: () => crypto.randomUUID(),
    today: localDay,
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  })

  async function answer(chat: RoutinesChat, message: string, routineId: string | undefined, signal: AbortSignal, focusRunId?: string): Promise<ChatReply> {
    const assistant = await chat.assistant({ store: services.store, routineId: () => routineId, focusRunId: () => focusRunId }, services.chatMemory)
    // This assistant has no tools, so there is no action to approve.
    const result = await assistant.turn(message, { signal, sessionId: `routine:${routineId ?? 'none'}`, approved: true })
    return { text: answerText(result), model: chat.model }
  }

  /** Keeps what a change left waiting or undoable, shows what was stored, and returns the words. */
  async function take(done: Exclude<RoutineChatTurn, { kind: 'answer' }>, thread: string, record = false): Promise<ChatReply & { record?: boolean }> {
    setPending(thread, done.kind === 'question' ? { thread, value: done.pending } : undefined)
    // A suggestion stays until a new one replaces it, or it is accepted or discarded; a stale one is refused on Accept.
    if (done.kind === 'proposed') setProposal(thread, { thread, value: done.proposal })
    if (done.kind === 'applied') {
      onApplied(done.routineId)
      await refresh()
    }
    return { text: done.text, ...(record && { record }) }
  }

  async function send(message: string, turn: ChatTurn): Promise<ChatReply> {
    const chat = services.chat?.()
    if (!chat) return noModel()
    const routineId = openId.current
    turn.progress('Working on it', { steps: ['Reading your message', 'Writing the reply'] })
    const done = await runRoutineChatTurn({ message, mode: turn.mode, pending: waiting.pendingOf(routineId ?? '')?.value, port: portFor(routineId), llmClient: readableReplies(chat.llm), model: chat.model, backend: chat.backend, signal: turn.signal })
    if (turn.signal.aborted) throw new Error('Stopped.')
    if (done.kind === 'answer') return answer(chat, message, routineId, turn.signal)
    const reply = await take(done, routineId ?? '')
    return { ...reply, model: chat.model }
  }

  // read again after a pick, so the box shows the new choice at once
  const [, setPicked] = useState(0)
  const connected = services.chat?.()
  const column = useProposingChat({
    name: 'routines',
    memory: services.chatMemory,
    linesKey: LINES_KEY,
    readWaiting: waiting.read,
    mode: { now: () => safeStorage.getItem(MODE_KEY), save: (m) => safeStorage.setItem(MODE_KEY, m) },
    modes: MODES,
    send,
    thread: routine?.id ?? '',
    model: connected?.model ?? '',
    suggestions: connected?.suggestions ?? [],
    onModel: (model) => {
      services.chat?.()?.setModel(model)
      setPicked((n) => n + 1)
    },
    emptyText: 'Say what should happen and when, and Aielia drafts a routine. Or ask why a run ended as it did.',
  })

  // A preview of a change shows only beside the routine it would change.
  const shown = waiting.proposalOf(thread)?.value
  // Accept and Discard take their own buttons away: the keyboard goes back to the message box
  const toBox = useRef(false)
  useEffect(() => {
    if (column.busy || !toBox.current) return
    toBox.current = false
    if (focusLost()) document.querySelector<HTMLElement>('textarea[aria-label="Message"]')?.focus()
  })
  const discard = (): void => { toBox.current = true; setProposal(thread, undefined) }
  const accept = (): void => void column.act(async () => {
    if (!shown) return undefined
    toBox.current = true
    const done = await acceptRoutineProposal(portFor(openId.current), shown)
    setProposal(thread, undefined)
    if (shown.kind === 'new') {
      await refresh()
      onOpen(shown.routine.id)
    }
    if (done.kind === 'answer') return undefined
    const reply = await take(done, thread, true)
    return shown.kind === 'new' ? { ...reply, thread: shown.routine.id } : reply
  })
  const undo = (routineId: string, actionId: string, refused: () => void): void => void column.act(async () => {
    const done = await undoRoutineChange(portFor(routineId), routineId, actionId)
    if (!done.ok) refused()
    await refresh()
    return { text: done.text, record: true }
  })

  const unsaved = column.notKept && <p role="alert">This chat could not be saved: the browser&apos;s storage is full or blocked. It is lost when the page is closed.</p>
  const preview = shown ? (
    <div className="routine-preview">
      <section aria-label="Preview of the change">
        <div className="routine-actions">
          <button type="button" className="plan-primary" disabled={column.busy} onClick={accept}>Accept</button>
          <button type="button" className="write__link" disabled={column.busy} onClick={discard}>Discard</button>
        </div>
      </section>
    </div>
  ) : undefined
  const toolbar = unsaved ? <>{unsaved}{preview}</> : preview

  const redo = (routineId: string, actionId: string): void => void column.act(async () => {
    const done = await redoRoutineChange(portFor(routineId), routineId, actionId)
    await refresh()
    return { text: done.text, record: true }
  })

  return {
    column,
    toolbar,
    undo,
    redo,
    forget: waiting.forget,
    reset: waiting.reset,
    explain: (runId: string): Promise<void> => column.act(async (turn) => {
      const chat = services.chat?.()
      if (!chat) return noModel()
      turn.progress('Reading the run', { steps: ['Reading the run', 'Writing the reply'] })
      return answer(chat, 'Explain this run.', openId.current, turn.signal, runId)
    }),
  }
}
