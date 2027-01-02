import { t } from '../messages/email'
import { useState } from 'react'
import type { ScreenedSender } from '@buildaharness/runtime/mail'
import { MailIcon } from './mail-ui'

interface Props {
  fresh: readonly ScreenedSender[]
  /** Blocked senders whose mail is in the inbox again. */
  blocked: readonly ScreenedSender[]
  /** Every sender blocked so far, so a block can be taken back. */
  blockedList: readonly string[]
  onAllow: (s: ScreenedSender) => void
  onBlock: (s: ScreenedSender) => void
  onUnblock: (sender: string) => void
  onOpen: (s: ScreenedSender) => void
  /** Whether blocking also moves their mail to Junk (not so in a read-only mailbox). */
  moves: boolean
  /** The decision just made, with a way back. */
  last?: { text: string; onUndo: () => void }
}

/** The "New senders" group above the list. Aielia suggests; the person decides with one press. */
export function NewSenders({ fresh, blocked, blockedList, onAllow, onBlock, onUnblock, onOpen, moves, last }: Props): React.JSX.Element | null {
  // The rows are drawn only while the group is open: closed, it is one line that repeats nothing from the list below.
  const [open, setOpen] = useState(false)
  if (fresh.length === 0 && blocked.length === 0 && blockedList.length === 0 && !last) return null
  const who = (s: ScreenedSender): string => (s.name ? `${s.name} <${s.sender}>` : s.sender)
  const blockLabel = moves ? t('blockAndJunk') : t('block')
  const rows = (list: readonly ScreenedSender[], again: boolean): React.JSX.Element[] => list.map((s) => (
    <li key={s.sender}>
      <button type="button" className="new-senders__open" onClick={() => onOpen(s)}>
        <span className="new-senders__who">{who(s)}</span>
        <span className="new-senders__subject">{s.subject || t('noSubject')}</span>
      </button>
      <span className="new-senders__why">{again ? t('youBlockedThisSenderAnd') : s.suggestion ? s.suggestion.decision === 'block' ? t('suggestsBlocking', { reason: s.suggestion.reason }) : t('suggestsAllowing', { reason: s.suggestion.reason }) : ''}</span>
      <span className="new-senders__acts">
        <button type="button" className={`email__iconbtn${s.suggestion?.decision === 'allow' ? ' is-suggested' : ''}`} aria-label={t('allow', { sender: s.sender })} title={t('allow2')} onClick={() => onAllow(s)}><MailIcon name="check" /></button>
        <button type="button" className={`email__iconbtn${again || s.suggestion?.decision === 'block' ? ' is-suggested' : ''}`} aria-label={`${blockLabel}: ${s.sender}`} title={blockLabel} onClick={() => onBlock(s)}><MailIcon name="block" /></button>
      </span>
    </li>
  ))
  const count = fresh.length + blocked.length
  return (
    <details className="new-senders" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{count > 0 ? t('newSenderCount', { count }) : t('senders')}</summary>
      {open && <><ul aria-label={t('newSenders')}>{rows(fresh, false)}{rows(blocked, true)}</ul>
      {blockedList.length > 0 && (
        <ul aria-label={t('blockedSenders')} className="new-senders__blocked">
          {blockedList.map((a) => <li key={a}><span>{t('blocked', { a })}</span><button type="button" onClick={() => onUnblock(a)}>{t('unblock')}</button></li>)}
        </ul>
      )}
      {last && <p role="status" className="new-senders__last">{last.text} <button type="button" onClick={last.onUndo}>{t('undo')}</button></p>}</>}
    </details>
  )
}
