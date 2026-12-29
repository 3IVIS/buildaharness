// Remembers, per conversation, the one staged action that is waiting for a yes, so a surface can show it again after the chat was left or
// the app restarted. Only the staged record's id is kept: what is shown is built from the record that would run, never from display text.
// Nothing here approves or applies anything; whether an answer is being carried out is asked of the shared claims. No node:* and no DOM imports.
import { fingerprintPassage, type ActionClaims, type ClaimLock, type ClaimRefusal, type ClaimState, type MemoryAdapter } from '@buildaharness/runtime'
import { PENDING_ACTION_MAX_AGE_MS, type PendingActionRecord } from './file-tools.js'

export type PendingActionKind = 'write' | 'shell' | 'email' | 'batch' | 'external' | 'revert' | 'reminder' | 'web'

/** What a reopened conversation shows: the request that is still waiting, why it no longer is, or that another window has it. */
export type PendingApprovalView =
  | { status: 'pending'; pendingActionId: string; pendingActionKind: PendingActionKind; reason: string; userMessage: string }
  /** `userMessage`: the message of a request that had no staged action, kept in the conversation when it was dropped. */
  | { status: 'dropped'; note: string; userMessage?: string }
  | { status: 'busy'; note: string }

export const DROPPED_APPROVAL_NOTE = 'A request here was waiting for your approval. It has been dropped and nothing was done. Ask again if you still want it.'
export const INTERRUPTED_APPROVAL_NOTE = 'You approved a request here, but Aielia stopped before it finished. It may or may not have been done: check before asking again.'
export const BUSY_APPROVAL_NOTE = 'A request here is being carried out in another window or tab. Reopen this chat to see the result.'
export const OPEN_ELSEWHERE_NOTE = 'A request here is waiting for your approval where you asked it. Nothing has been done.'
export const FAILED_BEFORE_WARNING = 'An earlier try to do this failed, so it may or may not have happened. Check before approving again.'

/** Why an answer was not carried out, as the person reads it. */
export const APPROVAL_REFUSALS: Record<ClaimRefusal, string> = {
  in_progress: 'This request is already being answered in another window or tab, so nothing was done here.',
  approved: 'This request was already approved, so nothing was done here.',
  declined: 'This request was already declined, so nothing was done here.',
  interrupted: INTERRUPTED_APPROVAL_NOTE,
  dropped: 'This request is no longer waiting, so nothing was done.',
  gone: 'This request is no longer waiting, so nothing was done.',
  failed_elsewhere: 'An earlier try to do this failed, so it may or may not have happened. Nothing was done here. Reopen this chat to see the request, and check before approving again.',
  no_lock: 'This browser cannot make sure a request is carried out only once (it has no Web Locks: use a current browser and an https address), so nothing was done.',
}

interface Mark {
  pendingActionId: string
  /** `message`: the whole message waits for a yes; nothing is staged. */
  kind: PendingActionKind | 'message'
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
  /** Forgets the paused tool loop of an action. */
  discardLoop(id: string): Promise<void>
  /** The question of a staged record, as it was first asked. */
  reason(record: PendingActionRecord): Promise<string>
  claims: ActionClaims
  lock: ClaimLock
  /** Keeps a dropped message-level request in the conversation. */
  keep(sessionId: string, userMessage: string, note: string): Promise<unknown>
  now?: () => number
}

/** The cards of message-level requests on screen: held until the conversation moves on or the tab closes. One per lock, i.e. per tab. */
const openCards = new WeakMap<ClaimLock, Map<string, () => Promise<void>>>()

const keyOf = (sessionId: string): string => `pending-approval:${sessionId}`
const listKey = (sessionId: string): string => `staged-actions:${sessionId}`

/** Everything a conversation has waiting or had waiting, so that deleting or undoing it ends all of it. Never removed with the conversation. */
interface Staged {
  /** Raised each time the requests are ended: a turn that began before stages nothing that can be approved. */
  revoked: number
  ids: string[]
  /** Message-level requests: a fingerprint of the message (never its words: this outlives the conversation) → the id its approval is claimed under. */
  gates: Record<string, string>
  /** Message fingerprint → how many reminders the list on its approval card holds. Absent when no list was shown. */
  reminders?: Record<string, number>
}

/** A message-level request that nothing is kept of any more (the data was deleted): refused like a gone action. */
const UNKNOWN_GATE = 'gate-gone'

/** The gate of a message. A list written by an earlier version is keyed by the message itself. */
const gateFor = (staged: Staged, userMessage: string): string | undefined => staged.gates[fingerprintPassage(userMessage)] ?? staged.gates[userMessage]

export class PendingApprovals {
  constructor(private readonly ports: PendingApprovalPorts) {}

  /** The message-level requests this assistant asked about, so one whose records were all deleted is not run. */
  private readonly asked = new Set<string>()

  private async staged(sessionId: string): Promise<Staged> {
    return ((await this.ports.memory.get(listKey(sessionId))) as Staged | null | undefined) ?? { revoked: 0, ids: [], gates: {} }
  }

  /** Read and written by one at a time, across everyone who shares the store. */
  private async listed<T>(sessionId: string, work: (staged: Staged) => Promise<T>): Promise<T> {
    let release: (() => Promise<void>) | null | undefined
    try {
      for (let tried = 0; !(release = await this.ports.lock.claim(`staged-actions:${sessionId}`)) && tried < 200; tried++) await new Promise((resolve) => setTimeout(resolve, 10))
    } catch {
      release = undefined // no locks here: nothing can be approved either
    }
    if (release === null) throw new Error('The requests of this chat are being changed elsewhere. Try again.')
    try {
      return await work(await this.staged(sessionId))
    } finally {
      await release?.()
    }
  }

  /** How often this conversation's requests were ended; read when a turn starts. */
  async revocations(sessionId: string): Promise<number> {
    return (await this.staged(sessionId)).revoked
  }

  /** The id a yes to this message is claimed under; undefined for a message nothing asked about. */
  async gateOf(sessionId: string, userMessage: string): Promise<string | undefined> {
    const gate = gateFor(await this.staged(sessionId), userMessage)
    return gate ?? (this.asked.has(`${sessionId}\n${userMessage}`) ? UNKNOWN_GATE : undefined)
  }

  /** The number of reminders on the list the person was shown for this message; undefined when none was. */
  async shownReminders(sessionId: string, userMessage: string): Promise<number | undefined> {
    return (await this.staged(sessionId)).reminders?.[fingerprintPassage(userMessage)]
  }

  async gateStands(sessionId: string, userMessage: string, gate: string): Promise<boolean> {
    return gateFor(await this.staged(sessionId), userMessage) === gate
  }

  /** The action, and those chained to it that still wait. */
  private async chainOf(id: string): Promise<string[]> {
    const chain: string[] = []
    for (let next: string | undefined = id; next && !chain.includes(next); ) {
      chain.push(next)
      next = (await this.ports.record(next).catch(() => undefined))?.nextPendingActionId
    }
    return chain
  }

  private async discardAll(id: string): Promise<void> {
    await this.ports.memory.delete(this.batchKey(id))
    await this.ports.discardLoop(id)
    await this.ports.discard(id).catch(() => undefined)
  }

  /**
   * Ends every request of a conversation that is being deleted or taken back, then runs `change`. `busy`, with nothing changed,
   * while one of them is being carried out: it is never said to have been stopped.
   */
  async revoke<T>(sessionId: string, change: () => Promise<T>): Promise<{ busy: true } | { busy: false; value: T }> {
    return this.listed(sessionId, async (staged) => {
      const mark = await this.read(sessionId)
      const ids: string[] = []
      for (const id of [...staged.ids, ...(mark?.pendingActionId ? [mark.pendingActionId] : [])]) ids.push(...(await this.chainOf(id)))
      const outcome = await this.ports.claims.revoke([...ids, ...Object.values(staged.gates)], (id) => this.discardAll(id), async () => {
        await this.ports.memory.set(listKey(sessionId), { revoked: staged.revoked + 1, ids: [], gates: staged.gates } satisfies Staged)
        await this.ports.memory.delete(keyOf(sessionId))
        await this.closeCard(sessionId)
        return change()
      })
      return outcome
    })
  }

  private async read(sessionId: string): Promise<Mark | undefined> {
    return ((await this.ports.memory.get(keyOf(sessionId))) as Mark | null | undefined) ?? undefined
  }

  private batchKey = (id: string): string => `batch-pending:${id}`

  private cards(): Map<string, () => Promise<void>> {
    let map = openCards.get(this.ports.lock)
    if (!map) openCards.set(this.ports.lock, (map = new Map()))
    return map
  }

  private async closeCard(sessionId: string): Promise<void> {
    const release = this.cards().get(sessionId)
    this.cards().delete(sessionId)
    await release?.()
  }

  /** A message waits for a yes before anything is done with it. */
  async gated(sessionId: string, userMessage: string, since?: number, shownReminders?: number): Promise<boolean> {
    const stands = await this.listed(sessionId, async (staged) => {
      if (since !== undefined && staged.revoked !== since) return false
      const key = fingerprintPassage(userMessage)
      const reminders = { ...staged.reminders }
      if (shownReminders === undefined) delete reminders[key]
      else reminders[key] = shownReminders
      await this.ports.memory.set(listKey(sessionId), { ...staged, reminders: Object.keys(reminders).length ? reminders : undefined, gates: { ...staged.gates, [key]: `gate-${globalThis.crypto.randomUUID()}` } } satisfies Staged)
      return true
    })
    this.asked.add(`${sessionId}\n${userMessage}`)
    if (!stands) return false
    const transcript = await this.ports.transcript(sessionId)
    const mark: Mark = { pendingActionId: '', kind: 'message', userMessage, messages: transcript.length, last: transcript.at(-1)?.content ?? '', stagedAt: (this.ports.now ?? Date.now)() }
    await this.ports.memory.set(keyOf(sessionId), mark)
    await this.closeCard(sessionId)
    const release = await this.ports.lock.claim(`action-card:${sessionId}`).catch(() => null)
    if (release) this.cards().set(sessionId, release)
    return true
  }

  /** The message of a request that waits with nothing staged. */
  async waitingMessage(sessionId: string): Promise<string | undefined> {
    const mark = await this.read(sessionId)
    return mark?.kind === 'message' ? mark.userMessage : undefined
  }

  /** A message-level request was declined (its exchange is recorded by the caller): a card still open elsewhere cannot approve it. */
  async declinedMessage(sessionId: string, userMessage: string): Promise<void> {
    const gate = gateFor(await this.staged(sessionId), userMessage)
    if (gate) await this.ports.claims.inspect(gate, (state) => (state ? Promise.resolve() : this.ports.claims.drop(gate)))
    if ((await this.read(sessionId))?.kind === 'message') await this.ports.memory.delete(keyOf(sessionId))
    await this.closeCard(sessionId)
  }

  /** A turn paused on a staged action. False when the conversation's requests were ended since the turn began: it is then discarded. */
  async waiting(sessionId: string, stop: { pendingActionId: string; kind: PendingActionKind; reason: string; userMessage: string }, since?: number): Promise<boolean> {
    return this.listed(sessionId, async (staged) => {
      const chain = await this.chainOf(stop.pendingActionId)
      if (since !== undefined && staged.revoked !== since) {
        await this.ports.claims.revoke(chain, (id) => this.discardAll(id), async () => undefined)
        return false
      }
      await this.ports.memory.set(listKey(sessionId), { ...staged, ids: [...new Set([...staged.ids, ...chain])] } satisfies Staged)
      const transcript = await this.ports.transcript(sessionId)
      const mark: Mark = {
        pendingActionId: stop.pendingActionId, kind: stop.kind, userMessage: stop.userMessage,
        messages: transcript.length, last: transcript.at(-1)?.content ?? '', stagedAt: (this.ports.now ?? Date.now)(),
        ...(stop.kind === 'batch' ? { batchReason: stop.reason } : {}),
      }
      await this.ports.memory.set(keyOf(sessionId), mark)
      return true
    })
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

  /** A new message: a mark whose note was already shown goes, and so does a message-level request. */
  async newMessage(sessionId: string): Promise<void> {
    const mark = await this.read(sessionId)
    if (mark?.note || mark?.kind === 'message') await this.ports.memory.delete(keyOf(sessionId))
    await this.closeCard(sessionId)
  }

  /** What to show when the conversation is opened. Safe to call more than once. */
  async view(sessionId: string): Promise<PendingApprovalView | undefined> {
    const mark = await this.read(sessionId)
    if (!mark) return undefined
    if (mark.note) return { status: 'dropped', note: mark.note }
    if (mark.kind === 'message') return this.viewMessage(sessionId, mark)
    const seen = await this.ports.claims.inspect(mark.pendingActionId, (state) => this.viewStaged(sessionId, mark.pendingActionId, state))
    return seen === 'busy' ? { status: 'busy', note: BUSY_APPROVAL_NOTE } : seen
  }

  private async viewMessage(sessionId: string, mark: Mark): Promise<PendingApprovalView> {
    // Reopened in the tab that asked: that card is off the screen. Otherwise the card may still be open elsewhere.
    await this.closeCard(sessionId)
    const release = await this.ports.lock.claim(`action-card:${sessionId}`).catch(() => undefined)
    if (release === null) return { status: 'busy', note: OPEN_ELSEWHERE_NOTE }
    try {
      await this.ports.memory.delete(keyOf(sessionId))
      await this.ports.keep(sessionId, mark.userMessage, DROPPED_APPROVAL_NOTE)
      return { status: 'dropped', note: DROPPED_APPROVAL_NOTE, userMessage: mark.userMessage }
    } finally {
      await release?.()
    }
  }

  /** Decided while nobody can answer the request. */
  private async viewStaged(sessionId: string, id: string, state: ClaimState | undefined): Promise<PendingApprovalView | undefined> {
    // Read again: it may have changed before the lock was had.
    const mark = await this.read(sessionId)
    if (!mark || mark.pendingActionId !== id || mark.kind === 'message') return undefined
    if (mark.note) return { status: 'dropped', note: mark.note }
    const kind = mark.kind
    const dropped = async (note: string): Promise<PendingApprovalView> => {
      await this.ports.claims.drop(id)
      if (kind === 'batch') await this.ports.memory.delete(this.batchKey(id))
      else await this.ports.discard(id).catch(() => undefined)
      await this.ports.memory.set(keyOf(sessionId), { ...mark, note })
      return { status: 'dropped', note }
    }
    if (state?.status === 'done') {
      await this.ports.memory.delete(keyOf(sessionId))
      return undefined
    }
    if (state?.status === 'claimed' || (mark.answered === 'yes' && state?.status !== 'failed')) return dropped(INTERRUPTED_APPROVAL_NOTE)
    const transcript = await this.ports.transcript(sessionId)
    // Declined, or taken back with /undo: the person knows; nothing to say.
    if (mark.answered === 'no' || transcript.length < mark.messages) {
      await dropped('')
      await this.ports.memory.delete(keyOf(sessionId))
      return undefined
    }
    if (state?.status === 'dropped' || transcript.length !== mark.messages || (transcript.at(-1)?.content ?? '') !== mark.last) return dropped(DROPPED_APPROVAL_NOTE)
    const pending = async (reason: string): Promise<PendingApprovalView> => {
      if (state?.status === 'failed') await this.ports.claims.seen(id)
      return { status: 'pending', pendingActionId: id, pendingActionKind: kind, reason: state?.status === 'failed' ? `${FAILED_BEFORE_WARNING}\n${reason}` : reason, userMessage: mark.userMessage }
    }
    const now = (this.ports.now ?? Date.now)()
    if (now - mark.stagedAt > PENDING_ACTION_MAX_AGE_MS) return dropped(DROPPED_APPROVAL_NOTE)
    if (kind === 'batch') {
      return (await this.ports.memory.get(this.batchKey(id))) && mark.batchReason ? pending(mark.batchReason) : dropped(DROPPED_APPROVAL_NOTE)
    }
    try {
      const record = await this.ports.record(id)
      return record && record.kind === kind ? await pending(await this.ports.reason(record)) : dropped(DROPPED_APPROVAL_NOTE)
    } catch {
      return dropped(DROPPED_APPROVAL_NOTE)
    }
  }
}
