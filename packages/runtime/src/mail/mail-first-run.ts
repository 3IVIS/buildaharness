// The steps of a mail app's first run, in order: the mail account first, then the AI, then the app. With no mail account an app opens a sample mailbox
// instead (the steps stay one click away). Pure. No `node:*`, no DOM.
export type MailFirstRunStep = 'account' | 'ai' | 'ready'

export interface MailFirstRunState {
  /** A mail account is connected. */
  account: boolean
  /** A model connection is saved. */
  connection: boolean
}

/** Which step is next: the mail account first, then the AI, then the app. */
export function nextMailFirstRunStep(s: MailFirstRunState): MailFirstRunStep {
  if (!s.account) return 'account'
  if (!s.connection) return 'ai'
  return 'ready'
}
