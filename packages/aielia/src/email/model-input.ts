import type { Account, Message } from './model.js'
import type { FolderRef } from './privacy.js'
import { mayReadMessage } from './privacy.js'
import { buildModelInput } from '../shared-parts.js'

/**
 * The single choke point (F8): every later phase builds model input from mail through `buildMailModelInput`, and no other
 * module in `email/` may import an LLM client (enforced by a source-scan test). Blocked mail yields no text at all, so a
 * caller cannot forward it by accident. The text is wrapped as untrusted; F9 adds flagging on top.
 */

export type MailField = 'headers' | 'body'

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
