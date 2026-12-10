import type { Account, Message } from './model'
import type { FolderRef } from './privacy'
import { mayReadMessage } from './privacy'
import { buildModelInput } from '../parts/untrusted'

/**
 * The single choke point (F8): every later phase builds model input from mail through `buildMailModelInput`, and no other
 * module in `email/` may import an LLM client (enforced by a source-scan test). Blocked mail yields no text at all, so a
 * caller cannot forward it by accident. The text is wrapped as untrusted; F9 adds flagging on top.
 */

export type MailField = 'headers' | 'body'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * Today, for a model that has to judge deadlines: it has no clock of its own. `now` is the caller's injected clock (ISO instant); the date is
 * given in UTC, so the same instant gives the same words on every machine.
 */
export function mailTodayLine(now: string): string {
  const d = new Date(now)
  return `Today is ${WEEKDAYS[d.getUTCDay()]} ${d.toISOString().slice(0, 10)} (UTC). A day or date a message names relative to when it was written counts from that message's Date; today's date says how soon it is and whether it has passed.`
}

/** A batch request over mail threads that are weighed against today: today's line, then the threads. */
export const mailDatedMessage = (today: string, texts: readonly string[]): string => `${today}\n\n${texts.join('\n\n=====\n\n')}`

export type MailModelInput = { ok: true; text: string } | { ok: false; reason: 'account_off' | 'excluded' }

export function buildMailModelInput(
  account: Pick<Account, 'aieliaMayRead' | 'excludedFolders' | 'excludedSenders'>,
  message: Message,
  folders: readonly FolderRef[] = [],
  fields: readonly MailField[] = ['headers', 'body'],
): MailModelInput {
  return buildModelInput<Message, 'account_off' | 'excluded'>(
    message,
    (m) => (mayReadMessage(account, m, folders) ? { ok: true } : { ok: false, reason: account.aieliaMayRead ? 'excluded' : 'account_off' }),
    (m) => {
      const parts: string[] = []
      if (fields.includes('headers')) {
        const from = m.from.name ? `${m.from.name} <${m.from.address}>` : m.from.address
        parts.push(`From: ${from}`, `To: ${m.to.map((a) => a.address).join(', ')}`, `Date: ${m.date}`, `Subject: ${m.subject}`)
      }
      if (fields.includes('body')) parts.push('', m.textBody)
      return parts.join('\n')
    },
  )
}
