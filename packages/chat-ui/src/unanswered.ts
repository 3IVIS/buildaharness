// The conversation keeps a message only once it has been answered, and a queued one not at all. Both are noted here, in the page's own
// storage, so that a turn that is cut off, fails or is stopped, and a reload or a close, do not lose them. Nothing here is part of the conversation the model is given.
import { webLocksClaim } from '@buildaharness/runtime'
import { dropDraft, readDraft, writeDraft } from './shared-ui/drafts'

interface Note {
  id: string
  message: string
  /** The conversation as it was when the turn began; absent until it has been read, and for a message that was never started. */
  messages?: number
  last?: string
}

type Said = { role: string; content: string }
type Transcript = () => Promise<readonly Said[]> | undefined

// The `chat:` keys go with "delete all my data" (forgetScreen).
const runningKey = (sessionId: string): string => `chat:running:${sessionId}`
const queuedKey = (sessionId: string): string => `chat:queued:${sessionId}`
const lockName = (sessionId: string): string => `chat-turn:${sessionId}`

function notes(sessionId: string): Note[] {
  const held = readDraft<Note | Note[] | null>(runningKey(sessionId))?.value
  // One note alone is how an earlier version kept it.
  return Array.isArray(held) ? held : held ? [{ ...held, id: held.id ?? 'earlier' }] : []
}
const keepNotes = (sessionId: string, all: Note[]): void => writeDraft(runningKey(sessionId), all, [])
const dropNote = (sessionId: string, id: string): void => keepNotes(sessionId, notes(sessionId).filter((n) => n.id !== id))
/** A message is noted once: sending it again takes the place of its earlier note. */
const addNote = (sessionId: string, note: Note): void => keepNotes(sessionId, [...notes(sessionId).filter((n) => n.message !== note.message), note])
const newNote = (message: string): Note => ({ id: crypto.randomUUID(), message })

/** Cut off, or reported as failed, after the exchange was already kept. */
function kept(note: Note, transcript: readonly Said[]): boolean {
  const [asked, reply] = [transcript.at(-2), transcript.at(-1)]
  return note.messages !== undefined && reply?.role === 'assistant' && asked?.content === note.message && (transcript.length !== note.messages || reply.content !== note.last)
}

export const queued = (sessionId: string): string[] => readDraft<string[]>(queuedKey(sessionId))?.value ?? []
export const keepQueued = (sessionId: string, messages: string[]): void => writeDraft(queuedKey(sessionId), messages, [])
export function unqueue(sessionId: string, message: string): void {
  const all = queued(sessionId)
  const at = all.lastIndexOf(message)
  if (at >= 0) keepQueued(sessionId, all.filter((_, i) => i !== at))
}

/** Keeps a message that got no reply until it is answered or removed. */
export const keepUnanswered = (sessionId: string, message: string): void => addNote(sessionId, newNote(message))

/** The person took this message back: it is forgotten, and no other. */
export function removeUnanswered(sessionId: string, message: string): void {
  unqueue(sessionId, message)
  keepNotes(sessionId, notes(sessionId).filter((n) => n.message !== message))
}

/**
 * Notes the message of a turn that is starting; call what is returned when the turn ends, however it ends, saying whether the message was
 * answered. One that was not stays noted.
 */
export function noteRunning(sessionId: string, message: string, transcript: Transcript): (answered: boolean) => void {
  const note = newNote(message)
  addNote(sessionId, note)
  // Held while the turn runs, so another tab does not call it cut off. Without Web Locks there is nothing to hold.
  const held = webLocksClaim().claim(lockName(sessionId)).catch(() => null)
  const began = transcript()?.then((t) => {
    const seen = { ...note, messages: t.length, last: t.at(-1)?.content ?? '' }
    keepNotes(sessionId, notes(sessionId).map((n) => (n.id === note.id ? seen : n)))
    return seen
  }, () => undefined)
  return (answered) => {
    if (answered) dropNote(sessionId, note.id)
    // A turn can fail after its exchange was kept; then the conversation has the message already.
    else void Promise.all([began, transcript()]).then(([seen, now]) => { if (seen && now && kept(seen, now)) dropNote(sessionId, note.id) }, () => undefined)
    void held.then((release) => release?.())
  }
}

export function forgetUnanswered(sessionId: string): void {
  dropDraft(runningKey(sessionId))
  dropDraft(queuedKey(sessionId))
}

/**
 * What got no reply, oldest first: messages whose turn was cut off, failed or was stopped, then those still queued when the page went.
 * `running`: another tab is still on this chat.
 */
export async function unanswered(sessionId: string, transcript: readonly Said[]): Promise<'running' | string[]> {
  const release = await webLocksClaim().claim(lockName(sessionId)).catch(() => undefined)
  if (release === null) return 'running'
  await release?.()
  keepNotes(sessionId, notes(sessionId).filter((n) => !kept(n, transcript)))
  // No turn is left to take the queued ones, so they are unanswered like the rest, and stay when the next message is queued.
  for (const message of queued(sessionId)) keepUnanswered(sessionId, message)
  keepQueued(sessionId, [])
  return notes(sessionId).map((n) => n.message)
}
