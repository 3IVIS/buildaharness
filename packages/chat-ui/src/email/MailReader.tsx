import { t } from '../messages/email'
import { useMemo, useRef, useState } from 'react'
import type { Message } from '@buildaharness/aielia'
import { Avatar, mailTime } from './mail-ui'
import { frameHeight, frameTraits, plainHeight, themeDocument, useFrameTheme, useReadingHeight, useWidth } from './reader-frame'
import { sanitizeMailHtml, sanitizeMailText, senderMismatch } from './reader-html'

const formatSize = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/**
 * The reader (U5). HTML mail renders only in a frame with `sandbox=""` (no scripts, no forms, no same-origin, no
 * navigation) from sanitised srcdoc. Remote images stay blocked until the user allows them for this message; images that look like tracking need a second, separate yes. Every link's
 * real destination is printed, a sender whose name claims another address is flagged, hidden text is reported not shown.
 * Attachments are listed and can be opened by the user; Aielia does not read them (plan Q6).
 */
export function MailReader({ message, onOpenAttachment, actions, spamReason, note }: {
  message: Message
  /** Absent when the mailbox cannot fetch attachments: they are then listed without an Open button. */
  onOpenAttachment?: (attachmentId: string) => void
  /** The things that can be done with this message, under its subject. */
  actions?: React.ReactNode
  /** Set when this message was judged probably spam, with why. */
  spamReason?: string
  /** Why it matters and what it says, shown under the subject. */
  note?: React.ReactNode
}): React.JSX.Element {
  const [allowImages, setAllowImages] = useState(false)
  const [allowTracking, setAllowTracking] = useState(false)
  const view = useMemo(
    () => (message.htmlBody
      ? sanitizeMailHtml(message.htmlBody, { allowRemoteImages: allowImages, allowTrackingImages: allowTracking, recipients: [...message.to, ...message.cc].map((a) => a.address) })
      : sanitizeMailText(message.textBody)),
    [message.htmlBody, message.textBody, message.to, message.cc, allowImages, allowTracking],
  )
  const trackers = view.trackingImages.length
  const ordinary = view.blockedImages.length - (allowTracking ? 0 : trackers)
  const frame = useRef<HTMLIFrameElement>(null)
  const theme = useFrameTheme(frame)
  const width = useWidth(frame)
  const traits = useMemo(() => frameTraits(view.srcdoc), [view.srcdoc])
  const themed = !traits.ownColours && theme !== undefined
  const reading = useReadingHeight(frame)
  const height = useMemo(
    () => (!traits.fits ? undefined : message.htmlBody ? frameHeight(view.visibleText, view, width) : plainHeight(message.textBody, width) ?? frameHeight(message.textBody, view, width)),
    [traits.fits, message.htmlBody, message.textBody, view, width],
  )
  const sender = senderMismatch(message.from)
  const mismatched = view.links.filter((l) => l.mismatch)
  return (
    <article aria-label={t('message')} className="mail-reader">
      <h3 className="mail-reader__subject">{message.subject || '(no subject)'}</h3>
      {note}
      {actions}
      {spamReason !== undefined && <p role="alert" className="mail-reader__warn" data-flag="probably_spam">{t('probablySpamDoNotFollow', { spamReason })}</p>}
      <header className="mail-reader__head">
        <Avatar name={message.from.name} address={message.from.address} size={40} />
        <div className="mail-reader__who">
          <p className="mail-reader__from">
            {message.from.name && <strong>{message.from.name} </strong>}
            <span>{t('ltGt', { address: message.from.address })}</span>
          </p>
          {message.to.length > 0 && <p className="mail-reader__to">{t('to', { names: message.to.map((a) => a.name ?? a.address).join(', ') })}</p>}
          {message.cc.length > 0 && <p className="mail-reader__to mail-reader__cc">{t('cc', { names: message.cc.map((a) => a.name ?? a.address).join(', ') })}</p>}
        </div>
        <time className="mail-reader__date" dateTime={message.date}>{mailTime(message.date)}</time>
      </header>
      {sender.mismatch && <p role="alert" className="mail-reader__warn" data-flag="sender_mismatch">{t('senderDoesNotMatch', { detail: sender.detail ?? '' })}</p>}
      {mismatched.length > 0 && (
        <p role="alert" className="mail-reader__warn" data-flag="link_mismatch">
          {t('aLinkShowsOneAddress', { links: mismatched.map((l) => `${l.text} → ${l.href}`).join('; ') })}
        </p>
      )}
      {view.hiddenText.length > 0 && <p role="note" className="mail-reader__warn" data-flag="hidden_text">{t('thisMessageContainsTextYou')}</p>}
      {ordinary > 0 && !allowImages && (
        <p role="note" className="mail-reader__note">
          {t('remote', { ordinary })}{' '}{ordinary === 1 ? 'image' : 'images'}{' '}{t('blockedShowing')}{' '}{ordinary === 1 ? 'it' : 'them'}{' '}{t('tellsTheSenderYouOpened')}{' '}
          <button type="button" onClick={() => setAllowImages(true)}>{t('showImages')}</button>
        </p>
      )}
      {trackers > 0 && !allowTracking && (
        <p role="note" className="mail-reader__note" data-flag="tracking_images">
          {trackers === 1 ? '1 image looks like tracking and stays blocked.' : t('imagesLookLikeTrackingAnd', { trackers })}{' '}
          <button type="button" onClick={() => setAllowTracking(true)}>{trackers === 1 ? t('loadItAnyway') : t('loadThemAnyway')}</button>
        </p>
      )}
      <iframe
        ref={frame} title={t('messageBody')} sandbox="" referrerPolicy="no-referrer"
        srcDoc={themed ? themeDocument(view.srcdoc, theme) : view.srcdoc}
        className={`mail-reader__frame${themed ? ' mail-reader__frame--themed' : ''}${height ? ' mail-reader__frame--fit' : ''}`}
        {...(height ? { style: { height } } : reading ? { style: { minHeight: reading } } : {})}
      />
      {view.links.length > 0 && (
        <details className="mail-reader__links">
          <summary>{t('links', { length: view.links.length })}</summary>
          <ul>{view.links.map((l, i) => <li key={i} data-mismatch={l.mismatch || undefined}>{l.text ? `${l.text} → ` : ''}{l.href}</li>)}</ul>
        </details>
      )}
      {message.attachments.length > 0 && !onOpenAttachment && <p className="mail-reader__note">{t('attachmentsCannotBeOpenedHere')}</p>}
      {message.attachments.length > 0 && (
        <ul aria-label={t('attachments')} className="mail-reader__attachments">
          {message.attachments.map((a) => (
            <li key={a.id}>
              {a.filename} <small>({formatSize(a.sizeBytes)})</small>{' '}
              {onOpenAttachment && <button type="button" aria-label={t('open3', { filename: a.filename })} onClick={() => onOpenAttachment(a.id)}>{t('open2')}</button>}
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}
