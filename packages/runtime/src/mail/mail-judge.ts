// The pieces of a `JudgeSpec` for mail threads: what a model is shown of a thread, and when a thread is judged again. A thread reaches a
// model only past the privacy gate (checked again here for every message, whatever the listing did), and always wrapped as outside text.
// Browser-safe, no node:* imports.
import { sha256Hex } from '../parts/canonical'
import { wrapUntrusted } from '../parts/untrusted'
import type { ItemSource } from './item-source'
import type { MailSource } from './mail-source'
import type { Thread } from './model'
import { buildMailModelInput, mailDatedMessage, mailTodayLine } from './mail-input'
import { mayReadMessage } from './privacy'

/** The threads of a mailbox as items, with the read side they come from (for what a model is shown of one). */
export type MailThreadItems = ItemSource<Thread> & { readonly mail: MailSource }

export interface MailJudgeOptions {
  /** Characters of one message body shown (default 2000). */
  maxBodyChars?: number
  /** Characters of one thread shown, in all (default 6000). Used by the 'thread' layout only. */
  maxChars?: number
  /**
   * What a model is shown of a thread. 'messages' (default) is Aielia's: `Thread "<id>" (N message(s), oldest first):` and each of the last
   * `maxMessages` messages through `buildMailModelInput` (its own outside-text wrapper; From with the name, To, Date, Subject, body cut at
   * `maxBodyChars` without a marker), joined by `---`; a message the privacy gate withholds is left out, the thread is skipped when none is
   * left. 'thread' is the earlier one-wrapper layout (thread subject, From and Date per message, a marker where text is cut).
   */
  layout?: 'messages' | 'thread'
  /** Messages shown per thread, newest last ('messages' layout; default 5). */
  maxMessages?: number
  /**
   * The line above the messages ('messages' layout). 'counted' (default): `Thread "<id>" (N message(s), oldest first):`. 'plain': `Thread "<id>":`, which is
   * how Aielia's junk request opens (`header: 'plain', maxMessages: 3, maxBodyChars: 1200` reproduces it).
   */
  header?: 'counted' | 'plain'
  /** For a judgement that weighs dates (a deadline): each batch's request opens with today's date. Off: only the threads, as before. */
  today?: boolean
  /** The clock behind that date (ISO instant; default the real time). */
  now?: () => string
}

export interface MailJudgeParts {
  id(thread: Thread): string
  basis(thread: Thread): Promise<string>
  render(thread: Thread): Promise<{ text: string } | { skip: string }>
  readId(shown: string): string
  /** With `today`: one batch's request, today's date then the threads. */
  userMessage?(texts: string[]): string
}

const oneLine = (s: string): string => s.replace(/[\r\n\u2028\u2029]+/g, ' ').trim()

export function mailJudgeParts(items: Pick<MailThreadItems, 'mail'>, options: MailJudgeOptions = {}): MailJudgeParts {
  const source = items.mail
  const bodyMax = Math.max(1, options.maxBodyChars ?? 2000)
  const max = Math.max(1, options.maxChars ?? 6000)
  const maxMessages = Math.max(1, options.maxMessages ?? 5)
  const messagesLayout = (options.layout ?? 'messages') === 'messages'
  const plainHeader = options.header === 'plain'
  const now = options.now ?? (() => new Date().toISOString())
  return {
    id: (t) => t.id,
    // the thread is judged again when mail is added to it or removed from it
    basis: async (t) => `thread:${(await sha256Hex(`${t.messageIds.join(',')}\u0000${t.lastMessageAt}`)).slice(0, 32)}`,
    readId: (shown) => shown.trim(),
    ...(options.today ? { userMessage: (texts: string[]) => mailDatedMessage(mailTodayLine(now()), texts) } : {}),
    async render(thread) {
      if (!source.account.aieliaMayRead) return { skip: messagesLayout ? 'account_off' : 'not_readable' }
      let read: Awaited<ReturnType<MailSource['getThread']>>
      try {
        read = await source.getThread(thread.id)
      } catch {
        return { skip: 'not_found' }
      }
      const folders = await source.listFolders()
      if (messagesLayout) {
        const ordered = [...read.messages].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-maxMessages)
        const shown: string[] = []
        let blocked: 'excluded' | 'account_off' | undefined
        for (const m of ordered) {
          const input = buildMailModelInput(source.account, { ...m, textBody: m.textBody.slice(0, bodyMax) }, folders)
          if (!input.ok) blocked = input.reason
          else shown.push(input.text)
        }
        if (shown.length === 0) return { skip: blocked ?? 'excluded' }
        const head = plainHeader ? `Thread ${JSON.stringify(thread.id)}:` : `Thread ${JSON.stringify(thread.id)} (${ordered.length} message(s), oldest first):`
        return { text: `${head}\n${shown.join('\n---\n')}` }
      }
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
