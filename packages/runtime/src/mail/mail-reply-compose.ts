// What a reply composer needs from an open draft: the suggestions still waiting for a yes or no, a suggestion as before and after, and the message to
// stage from the draft. Structural over the draft's own record (the suggestions live in whatever article model the app keeps the draft in), so any app's
// draft that has these fields works. No `node:*`, no DOM.
import { parseAddressList, type StagedMessage } from './mail-send'
import type { Address } from './model'

/** The pending suggestions on a draft, the ones the user still has to accept or reject. */
export function pendingSuggestions<S extends { state: string }>(draft: { meta: { suggestions: S[] } }): S[] {
  return draft.meta.suggestions.filter((s) => s.state === 'pending')
}

/** What the draft would become if this suggestion were accepted, for the before/after display. */
export function suggestionPreview(s: { span: { quote: string }; replacement: string }): { before: string; after: string } {
  return { before: s.span.quote, after: s.replacement || '(removed)' }
}

/** The message to stage from an open reply: the draft's To, any Cc/Bcc the user typed, subject and the current text. Throws EmailSendError('bad_address') on a bad address. */
export function stagedFromDraft(draft: { threadId?: string; to: Address[]; subject: string; body: string }, extra: { cc?: string; bcc?: string; to?: string } = {}): StagedMessage {
  return {
    ...(draft.threadId ? { threadId: draft.threadId } : {}),
    to: extra.to !== undefined ? parseAddressList(extra.to) : draft.to,
    cc: parseAddressList(extra.cc),
    bcc: parseAddressList(extra.bcc),
    subject: draft.subject,
    textBody: draft.body,
  }
}

const lower = (a: Address): string => a.address.trim().toLowerCase()

/** Who a reply to everyone goes to: the sender and the other To recipients, with Cc kept as Cc. The owner and repeats are left out. */
export function replyAllRecipients(account: { address: string }, message: { from: Address; to: Address[]; cc: Address[] }): { to: Address[]; cc: Address[] } {
  const seen = new Set([account.address.trim().toLowerCase()])
  const take = (xs: readonly Address[]): Address[] => xs.filter((a) => !seen.has(lower(a)) && !!seen.add(lower(a)))
  return { to: take([message.from, ...message.to]), cc: take(message.cc) }
}

const addressText = (a: Address): string => (a.name ? `${a.name} <${a.address}>` : a.address)

/** A message's date as a person reads it; one that cannot be read is kept as it is. */
const dateText = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** What a forwarded message starts as: the subject marked, room to write, and the original under its own heading. */
export function forwardDraft(message: { from: Address; to: Address[]; date: string; subject: string; textBody: string }): { subject: string; body: string } {
  const subject = /^(fwd?|fw):\s/i.test(message.subject) ? message.subject : `Fwd: ${message.subject}`
  const head = ['---------- Forwarded message ----------', `From: ${addressText(message.from)}`, `Date: ${dateText(message.date)}`, `Subject: ${message.subject}`, `To: ${message.to.map(addressText).join(', ')}`]
  return { subject, body: `\n\n${head.join('\n')}\n\n${message.textBody}` }
}
