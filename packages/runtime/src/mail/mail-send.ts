import { isLikelyEmailAddress } from '../parts/tool-server-support'
import { partialDeliveryOf, partialDeliveryReport } from '../parts/partial-delivery'
import { createApprovals, memoryStore, NotAppliedError, type ActionKind, type Pending, type PendingStore } from '../parts/approval'
import type { Address } from './model'
import { checkOutgoingText } from './outgoing-text'
import { EmailProviderError, type EmailProvider } from './provider'
import { SignInNeededError } from './token-source'

/** What a message handed to `createProviderSender` looks like (the app's `EmailMessage`, as far as the part needs it). */
export interface OutgoingEmail { to: string; cc?: string; bcc?: string; subject: string; body: string }
export type OutgoingResult = { provider: 'account'; id: string }
/** What sending needs of a mailbox. */
export type SendingProvider = Pick<EmailProvider, 'getThread' | 'delete'> & {
  createDraft(draft: Parameters<EmailProvider['createDraft']>[0]): Promise<{ id: string }>
  send(draftId: string): Promise<{ id: string }>
}

/** The words of the approval prompt: recipients (Cc and Bcc included), one WARNING line each, then subject and text. */
export function formatSendApproval(message: Pick<OutgoingEmail, 'to' | 'subject' | 'body' | 'cc' | 'bcc'>, warnings: string[] = []): string {
  const recipients = [`  To: ${message.to}`]
  if (message.cc) recipients.push(`  Cc: ${message.cc}`)
  if (message.bcc) recipients.push(`  Bcc: ${message.bcc}`)
  const warn = warnings.map((w) => `  WARNING: ${w}`)
  return `Proposes sending an email:\n${[...recipients, ...warn].join('\n')}\n  Subject: ${message.subject}\n\n${message.body}`
}

/**
 * Send through the account's own provider, behind staged approval (plans/aielia_email_plan.html, phase P3, decision 3).
 * A message is staged first and nothing leaves until `approve()` is given the fingerprint of exactly what was shown.
 * Changing any recipient, the subject or the text after staging changes the fingerprint, so the old approval no longer
 * matches and the user must approve again. The approval text lists every recipient (Cc and Bcc included), and a recipient
 * who is not on the thread being replied to gets an extra warning. An optional delay holds an approved message as a
 * provider draft until it is released; undo inside the delay deletes the draft. One staged message is sent at most once:
 * it is claimed before the first wait, and a send that failed in a way that may still have delivered it needs a new
 * approval that says so. The approval is the shared one (runtime, parts/approval): this file says what a send is, and
 * holds an approved message. Pure over the provider port and an
 * injected clock: no node:* and no DOM imports.
 */

export interface StagedMessage {
  /** Set when the message replies inside a thread. */
  threadId?: string
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  textBody: string
}

export type SendErrorCode = 'unknown_staged' | 'needs_reapproval' | 'not_pending' | 'no_recipient' | 'bad_address' | 'unfilled_gap' | 'unverified_text' | 'maybe_sent' | 'partly_sent'

export class EmailSendError extends Error {
  /** With `maybe_sent`: the message as it must now be approved again (new fingerprint, with the warning). */
  constructor(public readonly code: SendErrorCode, message: string, public readonly staged?: StagedSend) {
    super(message)
    this.name = 'EmailSendError'
  }
}

const norm = (a: string): string => a.trim().toLowerCase()

/** A draft with a fact still to be filled in, or text marked unverified, must not leave (the shared check, outgoing-text-check.ts). */
function refuseGaps(subject: string, textBody: string): void {
  const problem = checkOutgoingText(subject, textBody)
  if (problem) throw new EmailSendError(problem.code, problem.message)
}

/** Accepts "a@x.org" or a comma-separated list, each part held to the same rule as staging (isLikelyEmailAddress). */
export function parseAddressList(value: string | undefined): Address[] {
  if (!value) return []
  const out: Address[] = []
  for (const part of value.split(',')) {
    const address = part.trim()
    if (address === '') continue
    if (!isLikelyEmailAddress(address)) throw new EmailSendError('bad_address', `"${address}" is not a valid email address`)
    out.push({ address })
  }
  return out
}

/** Every To, Cc and Bcc address must be one a provider can deliver to, or nothing is staged: none is dropped on the way out. */
function refuseBadRecipients(m: StagedMessage): void {
  const bad = [...m.to, ...m.cc, ...m.bcc].find((a) => !isLikelyEmailAddress(a.address))
  if (bad) throw new EmailSendError('bad_address', `"${bad.address}" is not a valid email address`)
}

/** What the approver sees is what is hashed: every field that reaches the provider, in a fixed order. */
export function fingerprintMessage(m: StagedMessage): string {
  const list = (xs: Address[]): string[] => xs.map((a) => norm(a.address)).sort()
  return JSON.stringify([m.threadId ?? null, list(m.to), list(m.cc), list(m.bcc), m.subject, m.textBody])
}

/** Recipients (To, Cc, Bcc) who appear nowhere on the thread being replied to. Empty when the message starts a new thread. */
export async function offThreadRecipients(provider: SendingProvider, m: StagedMessage): Promise<string[]> {
  if (!m.threadId) return []
  const { messages } = await provider.getThread(m.threadId)
  const known = new Set<string>()
  // Not a draft: an unsent one (ours, left by a send that failed) would make its own recipients look like part of the thread.
  for (const msg of messages) if (!msg.flags?.draft) for (const a of [msg.from, ...msg.to, ...msg.cc]) known.add(norm(a.address))
  const seen = new Set<string>()
  const off: string[] = []
  for (const a of [...m.to, ...m.cc, ...m.bcc]) {
    const k = norm(a.address)
    if (!known.has(k) && !seen.has(k)) { seen.add(k); off.push(a.address) }
  }
  return off
}

export interface StagedSend {
  id: string
  message: StagedMessage
  fingerprint: string
  warnings: string[]
  /** Complete text for the approval prompt. */
  approvalText: string
}

export type SendStatus = 'staged' | 'sending' | 'held' | 'sent' | 'undone'

interface Entry {
  /** The record in the approval store, as last shown. */
  pending: Pending<StagedMessage>
  status: SendStatus
  draftId?: string
  releaseAt?: number
  sentId?: string
}

const KIND = 'mail_send'
export const MAYBE_SENT_WARNING = 'The last attempt to send this failed part way: it may already have been sent. Check the Sent folder before approving again.'

/**
 * Refused by our own switch or the person, or the server turned the sign-in down: nothing was handed over. Every other failure of `send` may
 * have delivered the message.
 */
const certainlyNotSent = (e: unknown): boolean => e instanceof SignInNeededError || (e instanceof EmailProviderError && (e.code === 'not_permitted' || e.code === 'unauthorized'))

export interface SendOptions {
  /** Seconds an approved message is held before it goes. Zero sends at once. */
  delaySeconds?: number
  now?: () => number
  /** Words of the approval prompt; the default is `formatSendApproval`. */
  formatApproval?: (message: Pick<OutgoingEmail, 'to' | 'subject' | 'body' | 'cc' | 'bcc'>, warnings: string[]) => string
}

const joinAddrs = (xs: Address[]): string => xs.map((a) => a.address).join(', ')

const approvalTextOf = (m: StagedMessage, warnings: readonly string[], format: SendOptions['formatApproval'] = formatSendApproval): string => format(
  { to: joinAddrs(m.to), cc: joinAddrs(m.cc) || undefined, bcc: joinAddrs(m.bcc) || undefined, subject: m.subject, body: m.textBody },
  [...warnings],
)

/** What the person is given to approve by: the content, the warnings shown with it, and how many attempts may already have sent it. */
const tokenOf = ({ payload, unknownOutcomes, shown }: Pending<StagedMessage>): string => {
  const warnings = (shown.warnings ?? []).filter((w) => w !== MAYBE_SENT_WARNING).sort()
  return `${fingerprintMessage(payload)}${warnings.length ? `#warnings-${JSON.stringify(warnings)}` : ''}${unknownOutcomes ? `#after-failed-send-${unknownOutcomes}` : ''}`
}

function present(pending: Pending<StagedMessage>, format?: SendOptions['formatApproval']): StagedSend {
  const message = structuredClone(pending.payload)
  const warnings = [...(pending.shown.warnings ?? [])]
  return { id: pending.id, message, fingerprint: tokenOf(pending), warnings, approvalText: approvalTextOf(message, warnings, format) }
}

export class SendCoordinator {
  private entries = new Map<string, Entry>()
  private seq = 0
  private readonly store: PendingStore = memoryStore()
  /** Why the last attempt on an id did not succeed, as it was thrown (the approval part keeps only its words). */
  private readonly causes = new Map<string, unknown>()
  constructor(private readonly provider: SendingProvider, private readonly opts: SendOptions = {}) {}

  private clock(): number { return (this.opts.now ?? Date.now)() }

  /** A send as an approval kind. `id` is the staged message it belongs to. */
  private kind(id: string): ActionKind<StagedMessage, { status: 'sent' | 'held'; messageId: string; releaseAt?: number }> {
    return {
      maybeAppliedWarning: MAYBE_SENT_WARNING,
      parse: (raw) => structuredClone(raw) as StagedMessage,
      preview: async (m) => {
        let off: string[]
        try {
          off = await offThreadRecipients(this.provider, m)
        } catch (e) {
          this.causes.set(id, e)
          throw e
        }
        const warnings = off.map((a) => `${a} was not on this thread`)
        return { basis: null, shown: { summary: `Send "${m.subject}"`, details: approvalTextOf(m, warnings, this.opts.formatApproval), warnings, reversible: false } }
      },
      apply: async (m) => {
        let draft: { id: string }
        try {
          draft = await this.provider.createDraft({
            threadId: m.threadId, to: m.to, cc: m.cc.length ? m.cc : undefined, bcc: m.bcc.length ? m.bcc : undefined, subject: m.subject, textBody: m.textBody,
          })
        } catch (e) {
          this.causes.set(id, e)
          throw new NotAppliedError(e instanceof Error ? e.message : String(e)) // nothing was sent
        }
        const delay = this.opts.delaySeconds ?? 0
        if (delay > 0) return { status: 'held', messageId: draft.id, releaseAt: this.clock() + delay * 1000 }
        try {
          const sent = await this.provider.send(draft.id)
          return { status: 'sent', messageId: sent.id }
        } catch (e) {
          // Some have it: the approval is used up. `approve` reports it, and nothing sends this message again.
          const partial = partialDeliveryOf(e)
          if (partial) {
            this.causes.set(id, new EmailSendError('partly_sent', partialDeliveryReport(m.subject, partial)))
            return { status: 'sent', messageId: '' }
          }
          this.causes.set(id, e)
          if (certainlyNotSent(e)) throw new NotAppliedError(e instanceof Error ? e.message : String(e))
          throw e
        }
      },
    }
  }

  private approvals(id: string, storeAs: string = id) {
    return createApprovals({ store: this.store, kinds: { [KIND]: this.kind(id) }, now: () => this.clock(), newId: () => storeAs })
  }

  async stage(message: StagedMessage): Promise<StagedSend> {
    if (message.to.length === 0) throw new EmailSendError('no_recipient', 'A message needs at least one To recipient.')
    refuseBadRecipients(message)
    refuseGaps(message.subject, message.textBody)
    const id = `send-${++this.seq}`
    const pending = (await this.approvals(id).stage(KIND, message)) as Pending<StagedMessage>
    this.entries.set(id, { pending, status: 'staged' })
    return present(pending, this.opts.formatApproval)
  }

  /** Replace the staged content. The new fingerprint differs from any earlier approval whenever the content differs. */
  async restage(id: string, message: StagedMessage): Promise<StagedSend> {
    const e = this.require(id)
    if (e.status !== 'staged') throw new EmailSendError('not_pending', `${id} is already ${e.status}`)
    if (message.to.length === 0) throw new EmailSendError('no_recipient', 'A message needs at least one To recipient.')
    refuseBadRecipients(message)
    refuseGaps(message.subject, message.textBody)
    // Staged beside the record first: the message may start going out while the recipients are looked up.
    const beside = `${id}.next`
    const staged = (await this.approvals(id, beside).stage(KIND, message)) as Pending<StagedMessage>
    await this.store.remove(beside)
    const now = this.require(id)
    if (now.status !== 'staged') throw new EmailSendError('not_pending', `${id} is already ${now.status}`)
    // The warning about an earlier attempt stays with the message, whatever is changed.
    now.pending = await this.reopen({ ...staged, id }, now.pending.unknownOutcomes ?? 0)
    return present(now.pending, this.opts.formatApproval)
  }

  /** Puts a record into the approval store with this many attempts that may have sent it, and returns it as now shown. */
  private async reopen(record: Pending<StagedMessage>, unknownOutcomes: number): Promise<Pending<StagedMessage>> {
    const marked = { ...record, ...(unknownOutcomes ? { unknownOutcomes } : {}) }
    await this.store.put(marked)
    if (!unknownOutcomes) return marked
    const seen = (await this.approvals(record.id).get(record.id)) as Pending<StagedMessage>
    // The recipients could not be looked up: show what was known, with the warning. It is checked again at approval.
    const next = seen.fingerprint ? seen : {
      ...marked, fingerprint: '',
      shown: { ...marked.shown, warnings: [MAYBE_SENT_WARNING, ...(marked.shown.warnings ?? []).filter((w) => w !== MAYBE_SENT_WARNING)] },
    }
    await this.store.put(next)
    return next
  }

  /**
   * Approve exactly the content whose fingerprint the user saw. A mismatch means the staged message changed since:
   * nothing is sent and the caller must show the new text for a fresh approval.
   */
  async approve(id: string, approvedFingerprint: string): Promise<{ status: 'sent' | 'held'; messageId: string; releaseAt?: number }> {
    const e = this.require(id)
    if (e.status !== 'staged') throw new EmailSendError('not_pending', `${id} is already ${e.status}`)
    if (approvedFingerprint !== tokenOf(e.pending)) throw new EmailSendError('needs_reapproval', `${id} changed after it was shown: approve it again`)
    // Claimed before the first wait, so an overlapping approval, restage or release finds it taken.
    e.status = 'sending'
    this.causes.delete(id)
    try {
      const approvals = this.approvals(id)
      let fingerprint = e.pending.fingerprint
      if (!fingerprint) {
        // The last preview could not be computed: compute it now, and use it only if it is what the token was given for.
        const now = (await approvals.get(id)) as Pending<StagedMessage> | undefined
        if (now?.fingerprint && tokenOf(now) !== approvedFingerprint) {
          await this.store.put(now)
          e.pending = now
          throw new EmailSendError('needs_reapproval', `${id} changed after it was shown: approve it again`, present(now, this.opts.formatApproval))
        }
        fingerprint = now?.fingerprint ?? ''
      }
      const r = await approvals.approve(id, fingerprint)
      if (r.status === 'applied') {
        const result = r.result as { status: 'sent' | 'held'; messageId: string; releaseAt?: number }
        e.status = result.status
        if (result.status === 'held') {
          e.draftId = result.messageId
          e.releaseAt = result.releaseAt
        } else e.sentId = result.messageId
        const partly = this.causes.get(id)
        if (partly instanceof EmailSendError && partly.code === 'partly_sent') throw partly
        return result
      }
      e.status = 'staged'
      if (r.status === 'not_applied') throw this.causes.get(id) ?? new Error(r.error)
      // An `invalid` refusal carries no preview ("cannot be checked"): what was last shown stays.
      if (r.current && !(r.status === 'refused' && r.reason === 'invalid')) e.pending = r.current as Pending<StagedMessage>
      if (r.status === 'outcome_unknown') throw new EmailSendError('maybe_sent', `${MAYBE_SENT_WARNING} (${r.error})`, present(e.pending, this.opts.formatApproval))
      if (r.reason === 'changed') throw new EmailSendError('needs_reapproval', `${id} changed after it was shown: approve it again`, present(e.pending, this.opts.formatApproval))
      if (r.reason === 'invalid') throw this.causes.get(id) ?? new Error(r.error)
      throw new EmailSendError('not_pending', `${id} is not waiting for approval`)
    } catch (err) {
      if (e.status === 'sending') e.status = 'staged'
      throw err
    }
  }

  /**
   * Sends every held message whose delay has passed. Returns the ids sent. A failure does not stop the others; the first one is thrown
   * afterwards. A refusal before the server leaves the message held; any other failure needs a fresh approval and is not retried.
   */
  async releaseDue(): Promise<string[]> {
    const out: string[] = []
    let failure: unknown
    for (const [id, e] of this.entries) {
      if (e.status === 'held' && e.draftId && e.releaseAt !== undefined && this.clock() >= e.releaseAt) {
        e.status = 'sending'
        try {
          const sent = await this.provider.send(e.draftId)
          e.status = 'sent'
          e.sentId = sent.id
          out.push(id)
        } catch (err) {
          const partial = partialDeliveryOf(err)
          if (partial) {
            e.status = 'sent'
            failure ??= new EmailSendError('partly_sent', partialDeliveryReport(e.pending.payload.subject, partial))
          } else if (certainlyNotSent(err)) { e.status = 'held'; failure ??= err }
          else {
            // Back to waiting for approval: only a fresh one, shown the warning, can send it again.
            e.pending = await this.reopen(e.pending, (e.pending.unknownOutcomes ?? 0) + 1)
            e.status = 'staged'
            failure ??= new EmailSendError('maybe_sent', `${MAYBE_SENT_WARNING} (${err instanceof Error ? err.message : String(err)})`, present(e.pending, this.opts.formatApproval))
          }
        }
      }
    }
    if (failure) throw failure
    return out
  }

  /** Cancels a held message: its draft is deleted and nothing is sent. Too late once the delay has passed and it went. */
  async undo(id: string): Promise<void> {
    const e = this.require(id)
    if (e.status !== 'held' || !e.draftId) throw new EmailSendError('not_pending', `${id} is ${e.status}: nothing to undo`)
    await this.provider.delete([e.draftId])
    e.status = 'undone'
  }

  status(id: string): SendStatus { return this.require(id).status }

  /** The message as it must be approved now, while it waits for approval. */
  staged(id: string): StagedSend | undefined {
    const e = this.entries.get(id)
    return e?.status === 'staged' ? present(e.pending, this.opts.formatApproval) : undefined
  }

  private require(id: string): Entry {
    const e = this.entries.get(id)
    if (!e) throw new EmailSendError('unknown_staged', `no staged message ${id}`)
    return e
  }
}

/**
 * A `SendEmail` transport over the account's provider, for the existing staged-action path (`applyPendingAction`), which
 * has already shown the approval and received the user's yes. Sends at once: the delay belongs to `SendCoordinator`.
 */
export function createProviderSender(provider: SendingProvider): (message: OutgoingEmail) => Promise<OutgoingResult> {
  return async (message) => {
    const to = parseAddressList(message.to)
    if (to.length === 0) throw new EmailSendError('no_recipient', 'A message needs at least one To recipient.')
    const cc = parseAddressList(message.cc)
    const bcc = parseAddressList(message.bcc)
    refuseGaps(message.subject, message.body)
    const draft = await provider.createDraft({ to, cc: cc.length ? cc : undefined, bcc: bcc.length ? bcc : undefined, subject: message.subject, textBody: message.body })
    const sent = await provider.send(draft.id)
    return { provider: 'account', id: sent.id }
  }
}

/** A message staged in a `SendCoordinator`, which stays the only thing that sends. */
export function sendKind(sender: SendCoordinator): ActionKind<{ stagedId: string }, { status: 'sent' | 'held'; messageId: string; releaseAt?: number; partial?: string }> {
  return {
    maybeAppliedWarning: MAYBE_SENT_WARNING,
    parse: (raw) => {
      const id = (raw as { stagedId?: unknown } | null)?.stagedId
      if (typeof id !== 'string') throw new Error('stagedId must be a string')
      return { stagedId: id }
    },
    preview: async ({ stagedId }) => {
      const s = sender.staged(stagedId)
      if (!s) throw new Error(`${stagedId} is not waiting for approval`)
      return {
        basis: s.fingerprint,
        shown: { summary: `Send "${s.message.subject}"`, details: s.approvalText, warnings: s.warnings.filter((w) => w !== MAYBE_SENT_WARNING), reversible: false },
      }
    },
    apply: async ({ stagedId }, { basis }) => {
      try {
        return await sender.approve(stagedId, basis as string)
      } catch (e) {
        // Some have it: this approval is closed as carried out, with the report of who did not.
        if (e instanceof EmailSendError && e.code === 'partly_sent') return { status: 'sent', messageId: '', partial: e.message }
        if (e instanceof EmailSendError && e.code === 'maybe_sent') throw e
        throw new NotAppliedError(e instanceof Error ? e.message : String(e))
      }
    },
  }
}

/** A coordinator over a provider (the way a design or another part makes one). */
export function createSendCoordinator(provider: EmailProvider, opts: SendOptions = {}): SendCoordinator {
  return new SendCoordinator(provider, opts)
}

/**
 * A sending provider over a plain transport (SMTP, a send API), where there is no mailbox: drafts are held in memory and
 * handed to `deliver` when sent. It knows no threads. A failure of `deliver` is taken as "may have been sent".
 */
export function createTransportProvider(deliver: (message: OutgoingEmail) => Promise<{ id?: string }>): SendingProvider {
  const drafts = new Map<string, OutgoingEmail>()
  let count = 0
  const list = (addresses?: readonly Address[]) => addresses?.map((a) => a.address).join(', ')
  return {
    async createDraft(draft) {
      const id = `draft-${++count}`
      const cc = list(draft.cc)
      const bcc = list(draft.bcc)
      drafts.set(id, { to: list(draft.to)!, ...(cc && { cc }), ...(bcc && { bcc }), subject: draft.subject, body: draft.textBody })
      return { id }
    },
    async send(id) {
      const message = drafts.get(id)
      if (!message) throw new EmailProviderError('not_found', `there is no draft ${id}`)
      drafts.delete(id)
      return { id: (await deliver(message)).id ?? id }
    },
    getThread: async () => { throw new EmailProviderError('not_found', 'threads cannot be read here') },
    delete: async (ids) => { for (const id of ids) drafts.delete(id) },
  }
}
