import { t } from '../messages/email'
import { useEffect, useRef, useState } from 'react'
import { EmailSendError, MAYBE_SENT_WARNING, acceptDraftEdit, rejectDraftEdit, type EmailReplyDraft, type SendCoordinator, type StagedSend } from '@buildaharness/aielia'
import type { StagedMessage } from '@buildaharness/runtime/mail'
import { pendingSuggestions, stagedFromDraft } from '@buildaharness/aielia'
import { clearOutgoingError, deliver, nextId, useOutgoing, outgoingOf, type Outgoing } from './kept'

/** What the composer writes: a reply drafted by Aielia (with its suggestions), a reply typed by hand, or a new message (no thread). */
export interface ComposerDraft {
  threadId?: string
  to: EmailReplyDraft['to']
  subject: string
  body: string
  meta?: EmailReplyDraft['meta']
  savedAs?: string
  /** A message passed on: it is headed Forward rather than New message. */
  forwarding?: boolean
  /** What the person typed in the fields that are not part of a reply's own draft. */
  toText?: string
  cc?: string
  bcc?: string
}

interface ComposerProps {
  initial: ComposerDraft
  /** Sends, behind the approval. Absent when this account does not send: the message can then only be saved to Drafts. */
  coordinator?: SendCoordinator
  /** Saves the message to the account's Drafts folder. Offered when there is no `coordinator`. */
  onSaveDraft?: (message: StagedMessage) => Promise<void>
  /** A line under the composer and in the approval: why it cannot send, or that the sample sends nothing. */
  note?: string
  /** Phones open the reply full screen. */
  fullScreen?: boolean
  /** Every change, so the text survives looking at another message. */
  onChange?: (draft: ComposerDraft) => void
  onSent?: (result: { status: 'sent' | 'held'; messageId: string }) => void
  onClose?: () => void
  /** Throws the message away. Closing keeps the text; this is the one way not to. The caller offers Undo. */
  onDiscard?: () => void
  /** Where the draft is kept, so a send or save in progress, and why it failed, are still known when this composer is drawn again. */
  keptAt?: { scope: string; key: string }
}
/**
 * A press on a blank part, a disabled button or a button that then goes leaves the keyboard on the page, where a letter would be a mail shortcut.
 * So while the composer (with what stands under it, `.composing`) is what was pressed or focused last, a key from anywhere else on the page does
 * nothing but Escape's own step out. A claimed key (`preventDefault`) is what the screen's shortcuts and panels pass over.
 */
function useLastPressedKeys(section: React.RefObject<HTMLElement>, stepOut: () => void): void {
  const escape = useRef(stepOut)
  escape.current = stepOut
  useEffect(() => {
    const area = (): Element | null => section.current?.closest('.composing') ?? section.current
    let mine = !!area()?.contains(document.activeElement)
    const at = (e: Event): void => { mine = !!area()?.contains(e.target as Node) }
    const key = (e: KeyboardEvent): void => {
      // Keys typed inside the composer itself are answered there.
      // a key sent to the window itself has no element behind it
      if (!mine || (e.target instanceof Node && section.current?.contains(e.target)) || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      if (e.key === 'Escape') { e.preventDefault(); escape.current(); return }
      const field = e.target instanceof HTMLElement && e.target.matches('input, textarea, select')
      if (!field && e.key.length === 1 && e.key !== ' ') e.preventDefault()
    }
    document.addEventListener('pointerdown', at, true)
    document.addEventListener('focusin', at, true)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', at, true)
      document.removeEventListener('focusin', at, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [section])
}

/** The send confirmation: every recipient, the subject and the text, plus an extra warning per recipient who is not on the thread. Send is the only way out that sends. */
export function SendApproval({ staged, note, sending, onApprove, onCancel }: { staged: StagedSend; note?: string; sending?: boolean; onApprove: () => void; onCancel: () => void }): React.JSX.Element {
  const m = staged.message
  const list = (xs: { address: string }[]): string => xs.map((a) => a.address).join(', ')
  // The panel opens under the text, often below the fold: bring it into view. Send is not focused, so Enter cannot send by accident.
  const box = useRef<HTMLDivElement>(null)
  // The keyboard goes to the panel itself, so it is read out as a question and Escape closes it.
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: 'nearest' }) }, [staged.id])
  return (
    <div ref={box} role="alertdialog" aria-label={t('approveSend')} tabIndex={-1} className="reply__approval">
      <h3>{t('sendThisMessage')}</h3>
      {note && <p className="reply__note">{note}</p>}
      <dl>
        <dt>{t('to2')}</dt><dd>{list(m.to)}</dd>
        {m.cc.length > 0 && <><dt>{t('cc2')}</dt><dd>{list(m.cc)}</dd></>}
        {m.bcc.length > 0 && <><dt>{t('bcc')}</dt><dd>{list(m.bcc)}</dd></>}
        <dt>{t('subject')}</dt><dd>{m.subject}</dd>
      </dl>
      <pre className="reply__text">{m.textBody}</pre>
      {staged.warnings.map((w) => <p key={w} role="alert" className="reply__warn">{t('warning', { w })}</p>)}
      <div className="reply__actions">
        <button type="button" className="reply__primary" onClick={onApprove} disabled={sending}>{sending ? t('sending') : t('send')}</button>
        <button type="button" onClick={onCancel} disabled={sending}>{t('backToEditing')}</button>
      </div>
    </div>
  )
}

/** The message being written, under the open mail or on its own: editable text, Cc/Bcc, suggestions to accept or reject, and a send that always goes through the approval. */
export function ReplyComposer({ initial, coordinator, onSaveDraft, note, fullScreen, onChange, onSent, onClose, onDiscard, keptAt }: ComposerProps): React.JSX.Element {
  const [draft, setDraft] = useState<ComposerDraft>(initial)
  const [staged, setStaged] = useState<StagedSend | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [own] = useState(() => ({ scope: 'composer', key: String(nextId()) }))
  const where = keptAt ?? own
  useOutgoing()
  const out = outgoingOf(where.scope, where.key)
  const busy = !!out?.busy
  const failure = error ?? out?.error
  // While the approval says it may already have gone, the line above gives only what the server said.
  const shownError = staged?.warnings.includes(MAYBE_SENT_WARNING) && failure?.startsWith(MAYBE_SENT_WARNING)
    ? failure.slice(MAYBE_SENT_WARNING.length).trim().replace(/^\(([\s\S]*)\)$/, 'The server said: $1') || undefined
    : failure
  const fresh = !initial.threadId
  const pending = draft.meta ? pendingSuggestions({ meta: draft.meta }) : []

  // A change after "Review and send" closes the approval: what is approved is always what the message says now.
  const change = (next: ComposerDraft): void => { setDraft(next); setStaged(null); onChange?.(next) }
  // Sending switched off while the question was open: it is taken away, and does not come back if the switch does.
  const maySend = !!coordinator
  useEffect(() => { if (!maySend) setStaged(null) }, [maySend])
  const act = (r: ReturnType<typeof acceptDraftEdit>): void => {
    if (r.ok) { change(r.draft); setError(null) } else setError(r.reason)
  }
  const message = (): StagedMessage => stagedFromDraft(draft, { ...(fresh ? { to: draft.toText ?? '' } : {}), cc: draft.cc ?? '', bcc: draft.bcc ?? '' })
  const review = async (): Promise<void> => {
    if (busy) return
    try {
      const next = await coordinator!.stage(message())
      // An attempt made before this composer was drawn may have delivered it: the approval says so.
      const warnings = out?.maybeSent && !next.warnings.includes(MAYBE_SENT_WARNING) ? [MAYBE_SENT_WARNING, ...next.warnings] : next.warnings
      setStaged({ ...next, warnings }); setError(null); clearOutgoingError(where.scope, where.key)
    } catch (e) { setError((e as Error).message) }
  }
  const going = (m: { subject: string; to: ReadonlyArray<{ address: string }> }, how: Outgoing['how']): Outgoing => ({ ...where, how, subject: m.subject, to: m.to.map((a) => a.address).join(', ') })
  const save = async (): Promise<void> => {
    let m: StagedMessage
    try {
      m = message()
      if (m.to.length === 0) throw new Error(t('aMessageNeedsAtLeast'))
    } catch (e) { setError((e as Error).message); return }
    setError(null)
    await deliver(going(m, 'save'), () => onSaveDraft!(m), () => undefined)
  }
  const approve = async (): Promise<void> => {
    if (!staged || outgoingOf(where.scope, where.key)?.busy) return
    setError(null)
    const failed = await deliver(going(staged.message, 'send'), () => coordinator!.approve(staged.id, staged.fingerprint), (r) => { setStaged(null); onSent?.(r) })
    // A send that may have gone out comes back to be approved again, with the warning on it.
    if (failed?.error instanceof EmailSendError && failed.error.staged) setStaged(failed.error.staged)
  }

  // Leaving the approval gives the keyboard back to the button that opened it.
  const reviewButton = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  const unstage = (): void => { returning.current = true; setStaged(null) }
  useEffect(() => { if (!staged && returning.current) { returning.current = false; reviewButton.current?.focus() } }, [staged])
  // What is typed or pressed in the composer is the composer's: no key of it reaches the mail shortcuts. Escape steps out one level: from the
  // approval to the text, then from the composer (what was written is kept).
  const stepOut = (): void => { if (staged) { if (!busy) unstage() } else onClose?.() }
  const keys = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return
    e.stopPropagation()
    if (e.key !== 'Escape') return
    e.preventDefault()
    stepOut()
  }
  const section = useRef<HTMLElement>(null)
  useLastPressedKeys(section, stepOut)
  const toFirst = fresh && draft.to.length === 0

  const field = (label: string, key: 'toText' | 'cc' | 'bcc'): React.JSX.Element => (
    <label className="reply__field"><span>{label}</span> <input value={draft[key] ?? ''} readOnly={busy} {...(key === 'toText' && toFirst ? { 'data-autofocus': true } : {})} onChange={(e) => change({ ...draft, [key]: e.target.value })} /></label>
  )
  return (
    <section ref={section} tabIndex={-1} aria-label={draft.forwarding ? t('forward') : fresh ? t('newMessage') : t('reply')} className={`reply${fullScreen ? ' reply--full' : ''}`} onKeyDown={keys}>
      <header className="reply__head"><strong>{draft.forwarding ? t('forward') : fresh ? t('newMessage') : draft.subject}</strong>{onClose && <button type="button" className="email__iconbtn" aria-label={fresh ? t('closeMessage') : t('closeReply')} title={t('close')} onClick={onClose}>×</button>}</header>
      {fresh ? field('To', 'toText') : <p className="reply__to"><span>{t('to2')}</span> {draft.to.map((a) => a.address).join(', ')}</p>}
      <div className="reply__copies">{field('Cc', 'cc')}{field('Bcc', 'bcc')}</div>
      {fresh && <label className="reply__field"><span>{t('subject')}</span> <input value={draft.subject} readOnly={busy} onChange={(e) => change({ ...draft, subject: e.target.value })} /></label>}
      <textarea aria-label={fresh ? t('messageText') : t('replyText')} {...(toFirst ? {} : { 'data-autofocus': true })} value={draft.body} readOnly={busy} onChange={(e) => change({ ...draft, body: e.target.value, savedAs: undefined })} rows={fullScreen ? 16 : 5} />
      {pending.length > 0 && (
        <ul aria-label={t('suggestions')} className="reply__suggestions">
          {pending.map((s) => (
            <li key={s.id} data-suggestion={s.id}>
              <del>{s.span.quote}</del> <ins>{s.replacement || '(removed)'}</ins>
              <span className="reply__reason">{s.reason}</span>
              <span className="reply__choose">
                <button type="button" className="reply__accept" disabled={busy} onClick={() => act(acceptDraftEdit(draft as EmailReplyDraft, s.id))}>{t('accept')}</button>
                <button type="button" disabled={busy} onClick={() => act(rejectDraftEdit(draft as EmailReplyDraft, s.id))}>{t('reject')}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {shownError && <p role="alert" className="reply__error">{shownError}</p>}
      {busy && <p role="status" className="reply__note">{out?.how === 'save' ? t('savingToDrafts') : t('sending')}</p>}
      {note && !staged && <p className="reply__note">{note}</p>}
      <div className="reply__actions">
        {onDiscard && <button type="button" className="reply__discard" onClick={onDiscard} disabled={busy}>{t('discard')}</button>}
        {coordinator
          ? <button ref={reviewButton} type="button" className="reply__primary" onClick={() => void review()} disabled={staged !== null || busy}>{t('reviewAndSend')}</button>
          : <button type="button" className="reply__primary" onClick={() => void save()} disabled={busy}>{t('saveToDrafts')}</button>}
      </div>
      {staged && coordinator && <SendApproval staged={staged} sending={busy} {...(note ? { note } : {})} onApprove={() => void approve()} onCancel={unstage} />}
    </section>
  )
}
