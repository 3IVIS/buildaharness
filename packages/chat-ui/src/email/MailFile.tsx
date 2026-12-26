import { useState } from 'react'
import { readMailFile } from '@buildaharness/runtime/mail'
import type { Message } from '@buildaharness/aielia'
import { ExportMenu } from '../shared-ui/ExportMenu'
import { exportText, TEXT_CHOICES } from '../shared-ui/export-document'
import { useFilePicker } from '../shared-ui/useFilePicker'
import { MailIcon, mailTime } from './mail-ui'
import { mailDocument } from './mail-document'
import { MailReader } from './MailReader'
import { SettingsSheet } from './SettingsSheet'

/** The largest mail file read: it is held in memory while it is open. */
const MAX_BYTES = 50_000_000

/**
 * "Open a mail file": a saved message (.eml) or mailbox (.mbox), read on screen with the same reader as the mailbox. It is not put into any
 * mailbox, not stored and not given to a model: closing it forgets it.
 */
export function useMailFile(): { button: React.JSX.Element; sheet: React.JSX.Element | null } {
  const [file, setFile] = useState<{ name: string; messages: Message[]; dropped: number }>()
  const [openId, setOpenId] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const read = async (chosen: File): Promise<void> => {
    const { messages, dropped } = readMailFile(chosen.name, await chosen.text())
    setProblem(messages.length === 0 ? `“${chosen.name}” has no mail that can be read. Choose a .eml or .mbox file.` : undefined)
    setOpenId(messages.length === 1 ? messages[0]!.id : undefined)
    setFile({ name: chosen.name, messages, dropped })
  }
  const picker = useFilePicker({
    accept: '.eml,.mbox,message/rfc822,application/mbox', label: 'Choose a mail file', onFile: (chosen) => void read(chosen).catch(() => { setProblem('The file could not be read.'); setFile({ name: chosen.name, messages: [], dropped: 0 }) }),
    limit: { bytes: MAX_BYTES, message: 'That file is too large to open (over 50 MB).', onError: (message) => { setProblem(message); setFile({ name: '', messages: [], dropped: 0 }) } },
  })
  const open = file?.messages.find((m) => m.id === openId)
  const button = (
    <>
      <button type="button" className="email__iconbtn" aria-label="Open a mail file" title="Open a mail file (.eml or .mbox)" onClick={picker.pick}><MailIcon name="openFile" /></button>
      {picker.input}
    </>
  )
  const sheet = file ? (
    <SettingsSheet label="Mail file" closeLabel="Close the mail file" onClose={() => { setFile(undefined); setProblem(undefined) }}>
      <div className="mail-file">
        <h2>{file.name || 'Mail file'}</h2>
        {problem ? <p role="alert">{problem}</p> : <p className="write__muted">Read from the file only: it is not added to your mail and Aielia’s AI does not see it.{file.dropped > 0 ? ` ${file.dropped} more messages in the file are not shown.` : ''}</p>}
        {open ? (
          <>
            {file.messages.length > 1 && <button type="button" className="write__link" onClick={() => setOpenId(undefined)}>← All messages</button>}
            <ExportMenu choices={TEXT_CHOICES} text="Save this message" onExport={(format) => { const doc = mailDocument([open]); void exportText(format, doc.markdown, { title: doc.title, generator: 'Aielia Email' }).catch(() => setProblem('The message could not be saved.')) }} />
            <MailReader key={open.id} message={open} />
          </>
        ) : (
          <ul className="mail-file__list">
            {file.messages.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => setOpenId(m.id)}>
                  <span className="mail-file__from">{m.from.name || m.from.address}</span>
                  <span className="mail-file__subject">{m.subject || '(no subject)'}</span>
                  <span className="write__muted">{mailTime(m.date)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SettingsSheet>
  ) : null
  return { button, sheet }
}
