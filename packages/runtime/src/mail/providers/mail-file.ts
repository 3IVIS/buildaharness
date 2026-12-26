// Mail saved to a file, read back: one message (.eml) or a mailbox of them (.mbox). Read with the same reader as IMAP mail; nothing is stored.
import type { Message } from '../model'
import { parseMail } from './imap-mime'

/** The most messages read from one file. */
export const MAIL_FILE_MAX_MESSAGES = 500

/** An mbox file cut into its messages: each begins with a "From " line at the start of the file or after a blank one. ">From " in a body is put back. */
export function splitMbox(text: string): string[] {
  const out: string[][] = []
  let blank = true
  for (const line of text.split('\r\n').join('\n').split('\n')) {
    if (blank && line.startsWith('From ')) out.push([])
    else {
      let unquoted = line
      let marks = 0
      while (unquoted[marks] === '>') marks++
      if (marks > 0 && unquoted.slice(marks).startsWith('From ')) unquoted = unquoted.slice(1)
      out[out.length - 1]?.push(unquoted)
    }
    blank = line === ''
  }
  return out.map((lines) => lines.join('\n').trim()).filter(Boolean)
}

/** The messages of a `.eml` or `.mbox` file, oldest first; `dropped` counts those past the limit. A file that is not mail gives none. */
export function readMailFile(name: string, text: string): { messages: Message[]; dropped: number } {
  const body = text.replace(/^\uFEFF/, '')
  const raws = body.startsWith('From ') || name.toLowerCase().endsWith('.mbox') ? splitMbox(body) : [body]
  const messages = raws.slice(0, MAIL_FILE_MAX_MESSAGES).flatMap((raw, i): Message[] => {
    const mail = parseMail(raw)
    // A message has a sender, a subject or a date; anything else is some other kind of file.
    if (!mail.headers['from'] && !mail.headers['subject'] && !mail.headers['date']) return []
    const dated = new Date(mail.headers['date'] ?? '')
    const id = `file-${i}`
    return [{
      id, accountId: 'file', threadId: id, providerId: id, folderIds: [], from: mail.from, to: mail.to, cc: mail.cc, subject: mail.subject,
      date: (Number.isNaN(dated.getTime()) ? new Date(0) : dated).toISOString(), headers: {}, textBody: mail.textBody,
      ...(mail.htmlBody ? { htmlBody: mail.htmlBody } : {}), attachments: mail.attachments, flags: { read: true, starred: false, draft: false },
    }]
  })
  return { messages: messages.sort((a, b) => a.date.localeCompare(b.date)), dropped: Math.max(0, raws.length - MAIL_FILE_MAX_MESSAGES) }
}
