// Remembers, per conversation, the one staged action that is waiting for a yes, so a surface can show it again after the chat was left or
// the app restarted. Only the staged record's id is kept: what is shown is built from the record that would run, never from display text.
// Nothing here approves or applies anything. No node:* and no DOM imports.
import type { MemoryAdapter } from '@buildaharness/runtime'
import { PENDING_ACTION_MAX_AGE_MS, type PendingActionRecord } from './file-tools.js'

export type PendingActionKind = 'write' | 'shell' | 'email' | 'batch' | 'external' | 'revert'

/** What a reopened conversation shows: the request that is still waiting, or why it no longer is. */
export type PendingApprovalView =
  | { status: 'pending'; pendingActionId: string; pendingActionKind: PendingActionKind; reason: string; userMessage: string }
  | { status: 'dropped'; note: string }

export const DROPPED_APPROVAL_NOTE = 'A request here was waiting for your approval. It has been dropped and nothing was done. Ask again if you still want it.'
export const INTERRUPTED_APPROVAL_NOTE = 'You approved a request here, but Aielia stopped before it finished. It may or may not have been done: check before asking again.'

interface Mark {
  pendingActionId: string
  kind: PendingActionKind
  userMessage: string
  /** The conversation as it was when the action was staged: anything said since makes the request stale. */
  messages: number
  last: string
  stagedAt: number
  /** A batch confirmation has no staged record: its question is kept as it was asked. */
  batchReason?: string
  /** Set before an answer is carried out, so it is never offered a second time. */
  answered?: 'yes' | 'no'
  /** A note was given for it; the next message removes the mark. */
  note?: string
}

export interface PendingApprovalPorts {
  memory: MemoryAdapter
  transcript(sessionId: string): Promise<{ content: string }[]>
  /** The staged record, undefined when there is none (or no workspace). */
  record(id: string): Promise<PendingActionRecord | undefined>
  discard(id: string): Promise<void>
  /** The question of a staged record, as it was first asked. */
  reason(record: PendingActionRecord): Promise<string>
  now?: () => number
}

const keyOf = (sessionId: string): string => `pending-approval:${sessionId}`

export class PendingApprovals {
  constructor(private readonly ports: PendingApprovalPorts) {}

  private async read(sessionId: string): Promise<Mark | undefined> {
    return ((await this.ports.memory.get(keyOf(sessionId))) as Mark | null | undefined) ?? undefined
  }

  private batchKey = (id: string): string => `batch-pending:${id}`

  /** A turn paused on a staged action. */
  async waiting(sessionId: string, stop: { pendingActionId: string; kind: PendingActionKind; reason: string; userMessage: string }): Promise<void> {
    const transcript = await this.ports.transcript(sessionId)
    const mark: Mark = {
      pendingActionId: stop.pendingActionId, kind: stop.kind, userMessage: stop.userMessage,
      messages: transcript.length, last: transcript.at(-1)?.content ?? '', stagedAt: (this.ports.now ?? Date.now)(),
      ...(stop.kind === 'batch' ? { batchReason: stop.reason } : {}),
    }
    await this.ports.memory.set(keyOf(sessionId), mark)
  }

  /** The person answered; to be called before the answer is carried out. */
  async answering(sessionId: string, pendingActionId: string, approved: boolean): Promise<void> {
    const mark = await this.read(sessionId)
    if (mark?.pendingActionId === pendingActionId) await this.ports.memory.set(keyOf(sessionId), { ...mark, answered: approved ? 'yes' : 'no' })
  }

  /** The answer was carried out. */
  async answered(sessionId: string, pendingActionId: string): Promise<void> {
    if ((await this.read(sessionId))?.pendingActionId === pendingActionId) await this.ports.memory.delete(keyOf(sessionId))
  }

  /** Carrying the answer out failed: offered again only if what was staged is still there, unapplied. */
  async failed(sessionId: string, pendingActionId: string): Promise<void> {
    const mark = await this.read(sessionId)
    if (mark?.pendingActionId !== pendingActionId) return
    const still = mark.kind === 'batch' ? await this.ports.memory.get(this.batchKey(pendingActionId)) : await this.ports.record(pendingActionId).catch(() => undefined)
    if (!still) return
    const { answered: _answered, ...rest } = mark
    await this.ports.memory.set(keyOf(sessionId), rest)
  }

  /** A new message: a mark whose note was already shown goes. */
  async newMessage(sessionId: string): Promise<void> {
    if ((await this.read(sessionId))?.note) await this.ports.memory.delete(keyOf(sessionId))
  }

  /** What to show when the conversation is opened. Safe to call more than once. */
  async view(sessionId: string): Promise<PendingApprovalView | undefined> {
    const mark = await this.read(sessionId)
    if (!mark) return undefined
    if (mark.note) return { status: 'dropped', note: mark.note }
    const dropped = async (note: string): Promise<PendingApprovalView> => {
      if (mark.kind === 'batch') await this.ports.memory.delete(this.batchKey(mark.pendingActionId))
      else await this.ports.discard(mark.pendingActionId).catch(() => undefined)
      await this.ports.memory.set(keyOf(sessionId), { ...mark, note })
      return { status: 'dropped', note }
    }
    if (mark.answered === 'yes') return dropped(INTERRUPTED_APPROVAL_NOTE)
    const transcript = await this.ports.transcript(sessionId)
    // Declined, or taken back with /undo: the person knows; nothing to say.
    if (mark.answered === 'no' || transcript.length < mark.messages) {
      await dropped('')
      await this.ports.memory.delete(keyOf(sessionId))
      return undefined
    }
    if (transcript.length !== mark.messages || (transcript.at(-1)?.content ?? '') !== mark.last) return dropped(DROPPED_APPROVAL_NOTE)
    const pending = (reason: string): PendingApprovalView => ({ status: 'pending', pendingActionId: mark.pendingActionId, pendingActionKind: mark.kind, reason, userMessage: mark.userMessage })
    const now = (this.ports.now ?? Date.now)()
    if (now - mark.stagedAt > PENDING_ACTION_MAX_AGE_MS) return dropped(DROPPED_APPROVAL_NOTE)
    if (mark.kind === 'batch') {
      return (await this.ports.memory.get(this.batchKey(mark.pendingActionId))) && mark.batchReason ? pending(mark.batchReason) : dropped(DROPPED_APPROVAL_NOTE)
    }
    try {
      const record = await this.ports.record(mark.pendingActionId)
      return record && record.kind === mark.kind ? pending(await this.ports.reason(record)) : dropped(DROPPED_APPROVAL_NOTE)
    } catch {
      return dropped(DROPPED_APPROVAL_NOTE)
    }
  }
}
