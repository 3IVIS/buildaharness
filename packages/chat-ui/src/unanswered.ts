// The conversation keeps a message only once its turn has ended, and a queued one not at all. Both are noted here, in the page's own
// storage, so a reload or a close does not lose them. Nothing here is part of the conversation the model is given.
import { webLocksClaim } from '@buildaharness/runtime'
import { dropDraft, readDraft, writeDraft } from './shared-ui/drafts'

interface Running {
  message: string
  /** The conversation as it was when the turn began; absent until it has been read. */
  messages?: number
  last?: string
}

type Said = { role: string; content: string }

// The `chat:` keys go with "delete all my data" (forgetScreen).
const runningKey = (sessionId: string): string => `chat:running:${sessionId}`
const queuedKey = (sessionId: string): string => `chat:queued:${sessionId}`
const lockName = (sessionId: string): string => `chat-turn:${sessionId}`

export const queued = (sessionId: string): string[] => readDraft<string[]>(queuedKey(sessionId))?.value ?? []
export const keepQueued = (sessionId: string, messages: string[]): void => writeDraft(queuedKey(sessionId), messages, [])
export function unqueue(sessionId: string, message: string): void {
  const all = queued(sessionId)
  const at = all.lastIndexOf(message)
  if (at >= 0) keepQueued(sessionId, all.filter((_, i) => i !== at))
}

/** Notes the message of a turn that is starting; call what is returned when the turn ends, however it ends. */
export function noteRunning(sessionId: string, message: string, transcript: () => Promise<readonly Said[]> | undefined): () => void {
  const note: Running = { message }
  writeDraft<Running | null>(runningKey(sessionId), note, null)
  // Held while the turn runs, so another tab does not call it cut off. Without Web Locks there is nothing to hold.
  const held = webLocksClaim().claim(lockName(sessionId)).catch(() => null)
  let over = false
  void transcript()?.then((t) => {
    if (!over) writeDraft<Running | null>(runningKey(sessionId), { ...note, messages: t.length, last: t.at(-1)?.content ?? '' }, null)
  }, () => undefined)
  return () => {
    over = true
    dropDraft(runningKey(sessionId))
    void held.then((release) => release?.())
  }
}

export function forgetRunning(sessionId: string): void {
  dropDraft(runningKey(sessionId))
}

export function forgetUnanswered(sessionId: string): void {
  forgetRunning(sessionId)
  dropDraft(queuedKey(sessionId))
}

/** What got no reply: the message whose turn was cut off, then those queued behind it. `running`: another tab is still on it. */
export async function unanswered(sessionId: string, transcript: readonly Said[]): Promise<'running' | { cut?: string; queued: string[] }> {
  const release = await webLocksClaim().claim(lockName(sessionId)).catch(() => undefined)
  if (release === null) return 'running'
  await release?.()
  const note = readDraft<Running | null>(runningKey(sessionId))?.value
  let cut = note?.message
  const [asked, reply] = [transcript.at(-2), transcript.at(-1)]
  // Cut off after the exchange was already kept.
  if (note?.messages !== undefined && reply?.role === 'assistant' && asked?.content === note.message && (transcript.length !== note.messages || reply.content !== note.last)) {
    forgetRunning(sessionId)
    cut = undefined
  }
  return { cut, queued: queued(sessionId) }
}
