import { useEffect, useRef, useState } from 'react'
import { EmailSendError, acceptDraftEdit, rejectDraftEdit, type EmailReplyDraft, type SendCoordinator, type StagedSend } from '@buildaharness/aielia'
import type { StagedMessage } from '@buildaharness/runtime/mail'
import { pendingSuggestions, stagedFromDraft } from './reply-compose'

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
}
/** The send confirmation: every recipient, the subject and the text, plus an extra warning per recipient who is not on the thread. Send is the only way out that sends. */
export function SendApproval({ staged, note, onApprove, onCancel }: { staged: StagedSend; note?: string; onApprove: () => void; onCancel: () => void }): React.JSX.Element {
  const m = staged.message
  const list = (xs: { address: string }[]): string => xs.map((a) => a.address).join(', ')
  // The panel opens under the text, often below the fold: bring it into view. Send is not focused, so Enter cannot send by accident.
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest' }) }, [staged.id])
  return (
    <div ref={box} role="alertdialog" aria-label="Approve send" className="reply__approval">
      <h3>Send this message?</h3>
      {note && <p className="reply__note">{note}</p>}
      <dl>
        <dt>To</dt><dd>{list(m.to)}</dd>
        {m.cc.length > 0 && <><dt>Cc</dt><dd>{list(m.cc)}</dd></>}
        {m.bcc.length > 0 && <><dt>Bcc</dt><dd>{list(m.bcc)}</dd></>}
        <dt>Subject</dt><dd>{m.subject}</dd>
      </dl>
      <pre className="reply__text">{m.textBody}</pre>
      {staged.warnings.map((w) => <p key={w} role="alert" className="reply__warn">Warning: {w}</p>)}
      <div className="reply__actions">
        <button type="button" className="reply__primary" onClick={onApprove}>Send</button>
        <button type="button" onClick={onCancel}>Back to editing</button>
      </div>
    </div>
  )
}

/** The message being written, under the open mail or on its own: editable text, Cc/Bcc, suggestions to accept or reject, and a send that always goes through the approval. */
export function ReplyComposer({ initial, coordinator, onSaveDraft, note, fullScreen, onChange, onSent, onClose }: ComposerProps): React.JSX.Element {
  const [draft, setDraft] = useState<ComposerDraft>(initial)
  const [staged, setStaged] = useState<StagedSend | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fresh = !initial.threadId
  const pending = draft.meta ? pendingSuggestions({ meta: draft.meta }) : []

  // A change after "Review and send" closes the approval: what is approved is always what the message says now.
  const change = (next: ComposerDraft): void => { setDraft(next); setStaged(null); onChange?.(next) }
  const act = (r: ReturnType<typeof acceptDraftEdit>): void => {
    if (r.ok) { change(r.draft); setError(null) } else setError(r.reason)
  }
  const message = (): StagedMessage => stagedFromDraft(draft, { ...(fresh ? { to: draft.toText ?? '' } : {}), cc: draft.cc ?? '', bcc: draft.bcc ?? '' })
  const review = async (): Promise<void> => {
    try { setStaged(await coordinator!.stage(message())); setError(null) } catch (e) { setError((e as Error).message) }
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const m = message()
      if (m.to.length === 0) throw new Error('A message needs at least one To recipient.')
      await onSaveDraft!(m); setError(null)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const approve = async (): Promise<void> => {
    if (!staged || busy) return
    setBusy(true)
    try { const r = await coordinator!.approve(staged.id, staged.fingerprint); setStaged(null); onSent?.(r) } catch (e) {
      // A send that may have gone out comes back to be approved again, with the warning on it.
      if (e instanceof EmailSendError && e.staged) setStaged(e.staged)
      setError((e as Error).message)
    } finally { setBusy(false) }
  }

  const field = (label: string, key: 'toText' | 'cc' | 'bcc'): React.JSX.Element => (
    <label className="reply__field"><span>{label}</span> <input value={draft[key] ?? ''} onChange={(e) => change({ ...draft, [key]: e.target.value })} /></label>
  )
  return (
    <section aria-label={draft.forwarding ? 'Forward' : fresh ? 'New message' : 'Reply'} className={`reply${fullScreen ? ' reply--full' : ''}`}>
      <header className="reply__head"><strong>{draft.forwarding ? 'Forward' : fresh ? 'New message' : draft.subject}</strong>{onClose && <button type="button" className="email__iconbtn" aria-label={fresh ? 'Close message' : 'Close reply'} title="Close" onClick={onClose}>×</button>}</header>
      {fresh ? field('To', 'toText') : <p className="reply__to"><span>To</span> {draft.to.map((a) => a.address).join(', ')}</p>}
      <div className="reply__copies">{field('Cc', 'cc')}{field('Bcc', 'bcc')}</div>
      {fresh && <label className="reply__field"><span>Subject</span> <input value={draft.subject} onChange={(e) => change({ ...draft, subject: e.target.value })} /></label>}
      <textarea aria-label={fresh ? 'Message text' : 'Reply text'} value={draft.body} onChange={(e) => change({ ...draft, body: e.target.value, savedAs: undefined })} rows={fullScreen ? 16 : 5} />
      {pending.length > 0 && (
        <ul aria-label="Suggestions" className="reply__suggestions">
          {pending.map((s) => (
            <li key={s.id} data-suggestion={s.id}>
              <del>{s.span.quote}</del> <ins>{s.replacement || '(removed)'}</ins>
              <span className="reply__reason">{s.reason}</span>
              <span className="reply__choose">
                <button type="button" className="reply__accept" onClick={() => act(acceptDraftEdit(draft as EmailReplyDraft, s.id))}>Accept</button>
                <button type="button" onClick={() => act(rejectDraftEdit(draft as EmailReplyDraft, s.id))}>Reject</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="reply__error">{error}</p>}
      {note && !staged && <p className="reply__note">{note}</p>}
      <div className="reply__actions">
        {coordinator
          ? <button type="button" className="reply__primary" onClick={() => void review()} disabled={staged !== null}>Review and send</button>
          : <button type="button" className="reply__primary" onClick={() => void save()} disabled={busy}>Save to Drafts</button>}
      </div>
      {staged && <SendApproval staged={staged} {...(note ? { note } : {})} onApprove={() => void approve()} onCancel={() => setStaged(null)} />}
    </section>
  )
}
