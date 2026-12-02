// The pieces of a `JudgeSpec` for mail threads: what a model is shown of a thread, and when a thread is judged again. A thread reaches a
// model only past the privacy gate (checked again here for every message, whatever the listing did), and always wrapped as outside text.
// Browser-safe, no node:* imports.
import { sha256Hex } from '../parts/canonical'
import { wrapUntrusted } from '../parts/untrusted'
import type { ItemSource } from './item-source'
import type { MailSource } from './mail-source'
import type { Thread } from './model'
import { mayReadMessage } from './privacy'

/** The threads of a mailbox as items, with the read side they come from (for what a model is shown of one). */
export type MailThreadItems = ItemSource<Thread> & { readonly mail: MailSource }

export interface MailJudgeOptions {
  /** Characters of one message body shown (default 2000). */
  maxBodyChars?: number
  /** Characters of one thread shown, in all (default 6000). */
  maxChars?: number
}

export interface MailJudgeParts {
  id(thread: Thread): string
  basis(thread: Thread): Promise<string>
  render(thread: Thread): Promise<{ text: string } | { skip: string }>
  readId(shown: string): string
}

const oneLine = (s: string): string => s.replace(/[\r\n\u2028\u2029]+/g, ' ').trim()

export function mailJudgeParts(items: Pick<MailThreadItems, 'mail'>, options: MailJudgeOptions = {}): MailJudgeParts {
  const source = items.mail
  const bodyMax = Math.max(1, options.maxBodyChars ?? 2000)
  const max = Math.max(1, options.maxChars ?? 6000)
  return {
    id: (t) => t.id,
    // the thread is judged again when mail is added to it or removed from it
    basis: async (t) => `thread:${(await sha256Hex(`${t.messageIds.join(',')}\u0000${t.lastMessageAt}`)).slice(0, 32)}`,
    readId: (shown) => shown.trim(),
    async render(thread) {
      if (!source.account.aieliaMayRead) return { skip: 'not_readable' }
      let read: Awaited<ReturnType<MailSource['getThread']>>
      try {
        read = await source.getThread(thread.id)
      } catch {
        return { skip: 'not_found' }
      }
      const folders = await source.listFolders()
      if (!read.messages.every((m) => mayReadMessage(source.account, m, folders))) return { skip: 'not_readable' }
      const parts = [`Thread: ${oneLine(thread.id)}`, `Subject: ${oneLine(thread.subject)}`]
      for (const m of read.messages) {
        parts.push(`From: ${oneLine(m.from.address)}\nDate: ${m.date}\n\n${m.textBody.length > bodyMax ? `${m.textBody.slice(0, bodyMax)}\n[The text was cut here.]` : m.textBody}`)
      }
      let text = parts.join('\n\n---\n\n')
      if (text.length > max) text = `${text.slice(0, max)}\n[The text was cut here.]`
      return { text: wrapUntrusted(text) }
    },
  }
}
