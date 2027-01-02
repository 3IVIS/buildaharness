import { messages } from './translate'

/** The words around a chat message. */
export const english = {
  you: 'You',
  error: 'Error',
  copy: 'Copy message',
  copied: 'Copied',
  copyFailed: 'Could not copy. Select the text and copy it yourself.',
  editAndSend: 'Edit and send again',
  why: 'Why this answer',
  sources: 'Sources',
  regenerate: 'Regenerate reply',
  previous: 'Previous version',
  next: 'Next version',
  versionOf: 'Version {n} of {total}',
  connect: 'Connect a model',
  retry: 'Retry',
}

export const t = messages(english)
