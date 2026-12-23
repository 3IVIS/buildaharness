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
