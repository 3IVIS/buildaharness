// What the chat screen's header and panel actions do around the assistant, over ports: undo the last exchange (and which lines of the screen go with it),
// clear the conversation, export the transcript, delete everything the browser keeps, open the goals and memory panels, run one memory-panel action with
// its busy flag and reload. Each says nothing and does nothing while the assistant is still starting. The wording of the exports and of the undo, the
// parsing and the panels are shared modules, passed in; the state and the JSX stay with the screen.
import { declineHandling, decideSubmit } from './chat-app-state'

export interface SessionAssistant<Entry> {
  getTranscript(sessionId: string): Promise<Entry[]>
  clearSession(sessionId: string): Promise<unknown>
  undoLastTurn(sessionId: string): Promise<{ undone: boolean; inProgress?: boolean }>
}

export interface SessionPorts<Assistant> {
  assistant(): Assistant | null
  sessionId(): string
}

export const UNDO_NOTICE_PENDING = 'Removed the request that was waiting for approval.'
export const UNDO_NOTICE_EXCHANGE = 'Removed the last exchange (your message and the reply).'
export const UNDO_NOTICE_MS = 5000
/** A request of the conversation is being carried out: nothing was removed, and it is not said to have been stopped. */
export const RUNNING_NOTICE = 'A request in this chat is being carried out right now, so nothing was changed. Try again when it has finished.'

/** Removes the last exchange. `plan` is the shared decision (planUndo) over the transcript as it stands before. */
export async function undoLastTurnFlow<Entry>(
  p: SessionPorts<SessionAssistant<Entry>> & { plan(transcript: Entry[]): { nothingToUndo: true } | { nothingToUndo: false; wasPendingApproval: boolean }; notice(text: string | null): void; dropEntries(wasPendingApproval: boolean): void; later?(fn: () => void, ms: number): void },
): Promise<void> {
  const assistant = p.assistant()
  if (!assistant) return
  const plan = p.plan(await assistant.getTranscript(p.sessionId()))
  if (plan.nothingToUndo) return
  const { wasPendingApproval } = plan
  const result = await assistant.undoLastTurn(p.sessionId())
  if (!result.undone && !result.inProgress) return
  p.notice(result.inProgress ? RUNNING_NOTICE : wasPendingApproval ? UNDO_NOTICE_PENDING : UNDO_NOTICE_EXCHANGE)
  ;(p.later ?? ((fn, ms) => void setTimeout(fn, ms)))(() => p.notice(null), UNDO_NOTICE_MS)
  if (result.undone) p.dropEntries(wasPendingApproval)
}

/** Ends the conversation, then resets what the screen derived from it. */
export async function clearConversationFlow(p: SessionPorts<{ clearSession(sessionId: string): Promise<unknown> }> & { reset(): void }): Promise<void> {
  const assistant = p.assistant()
  if (!assistant) return
  const result = (await assistant.clearSession(p.sessionId())) as { inProgress?: boolean } | undefined
  if (!result?.inProgress) p.reset()
}

/** The transcript as a file, unless there is nothing in it. */
export async function exportTranscriptFlow<Entry>(p: SessionPorts<{ getTranscript(sessionId: string): Promise<Entry[]> }> & { save(transcript: Entry[]): void }): Promise<void> {
  const assistant = p.assistant()
  if (!assistant) return
  const transcript = await assistant.getTranscript(p.sessionId())
  if (transcript.length > 0) p.save(transcript)
}

/** Everything the browser keeps, after a yes: the session first (best effort, the databases go next anyway), then the stored data, then a fresh start. */
export async function deleteAllDataFlow(p: SessionPorts<{ clearSession(sessionId: string): Promise<unknown> }> & { confirm(): boolean; deleteData(): Promise<void>; reload(): void }): Promise<void> {
  if (!p.confirm()) return
  try { await p.assistant()?.clearSession(p.sessionId()) } catch { /* the databases are removed next anyway */ }
  await p.deleteData()
  p.reload()
}

/** Opens a panel that shows data from the assistant: shown as loading first (never the last open's data), then filled when the assistant is there. */
export async function openPanelFlow<Assistant, Data>(p: SessionPorts<Assistant> & { show(): void; loading(): void; set(data: Data): void; load(assistant: Assistant, sessionId: string): Promise<Data> }): Promise<void> {
  p.show()
  p.loading()
  const assistant = p.assistant()
  if (!assistant) return
  p.set(await p.load(assistant, p.sessionId()))
}

/** One memory-panel action: busy while it runs, its result line shown, then the lists reloaded. */
export async function memoryPanelActionFlow<Assistant>(p: { assistant(): Assistant | null; busy(on: boolean): void; message(line: string): void; reload(): Promise<void> }, action: (assistant: Assistant) => Promise<string>): Promise<void> {
  const assistant = p.assistant()
  if (!assistant) return
  p.busy(true)
  try {
    p.message(await action(assistant))
    await p.reload()
  } finally {
    p.busy(false)
  }
}

export interface SubmitPorts {
  /** The screen answers it itself (a command): whether it was one. */
  answerCommand(message: string): boolean
  keyMissing(): boolean
  busy(): boolean
  steeringEnabled(): boolean
  needSetup(): void
  /** A message sent mid-turn: handed to the steering channel, the composer emptied, the message shown below the live reply. */
  queue(message: string): void
  /** An ordinary message: the first-load illustration and the composer are done with, the message is shown as the person's, and the turn runs. */
  send(message: string): void
}

/** What pressing Send does with the composer's text. */
export function submitChatMessage(p: SubmitPorts, text: string): void {
  const message = text.trim()
  if (p.answerCommand(message)) return
  const decision = decideSubmit({ message, keyMissing: p.keyMissing(), busy: p.busy(), steeringEnabled: p.steeringEnabled() })
  if (decision === 'need_setup') p.needSetup()
  else if (decision === 'queue') p.queue(message)
  else if (decision === 'send') p.send(message)
}

/** A declined approval: a staged action resumes (to be discarded), a message-level gate is only recorded, now or when the running turn ends. */
export function declineApprovalFlow(p: { resume(): void; deferRecord(): void; record(): void; turnRunning(): boolean }, pendingActionId: string | undefined): void {
  const handling = declineHandling({ pendingActionId, turnRunning: p.turnRunning() })
  if (handling === 'resume') p.resume()
  else if (handling === 'defer_record') p.deferRecord()
  else p.record()
}
