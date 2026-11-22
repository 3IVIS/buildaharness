import type { CatchUpView, FilingView, EmailReplyDraft, RuleProposal, SendersView, SpamView } from '@buildaharness/aielia'

/**
 * How the review tasks answer, drawn inside a chat message of the Aielia column. Everything here reads: nothing is moved, saved to Mail or sent,
 * and spam and rules are proposals. Text from mail (subjects, reasons, names) is only ever rendered as text.
 */

export interface RulesView { proposals: RuleProposal[]; filed: number; sampled: number; eligible: number }

const matchText = (m: RuleProposal['rule']['match']): string => (m.kind === 'sender' ? m.address : m.kind === 'domain' ? m.domain : m.kind === 'list_header' ? m.value : m.kind === 'subject_pattern' ? m.pattern : m.text)

export function CatchUpResult({ view, onOpen }: { view: CatchUpView; onOpen?: (threadId: string) => void }): React.JSX.Element {
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  return (
    <div>
      <p className="wb__lead">{view.summary.join(' ')}</p>
      <ul className="wb__list">
        {view.needsResponse.map((n) => (
          <li key={n.threadId}>
            {onOpen ? <button type="button" className="wb__link" onClick={() => onOpen(n.threadId)}>{n.subject}</button> : n.subject}
            <span className="wb__muted">{n.folder ? ` (in ${n.folder})` : ''} {n.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SpamResult({ view }: { view: SpamView }): React.JSX.Element {
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  return (
    <p>
      {view.rows.length} probably spam, {view.unsure} unsure, {view.notSpam} not spam of {view.threads} threads (last {view.windowDays} days).
      {view.rows.length > 0 ? ' They are listed above your messages. ' : ' '}Nothing was moved. A company&apos;s newsletter is never called spam: only suspicious senders and unsolicited sales are candidates.
    </p>
  )
}

export function FilingResult({ view, onOpen }: { view: FilingView; onOpen?: (threadId: string) => void }): React.JSX.Element {
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  const placed = view.groups.reduce((n, g) => n + g.rows.length, 0)
  return (
    <div>
      <p className="wb__lead">
        {placed} of {view.informative} informative threads have a suggested folder (last {view.windowDays} days). {view.needAction} need you and are left alone.
        {view.undecided > 0 ? ` ${view.undecided} had no clear folder and stay in the inbox.` : ''} Nothing was moved.
      </p>
      {view.groups.map((g) => (
        <details key={`${g.isNew ? 'n' : 'f'}:${g.folder}`} className="wb__group" open={view.groups.length <= 4}>
          <summary>{g.isNew ? `New folder “${g.folder}”` : g.folder} ({g.rows.length})</summary>
          <ul className="wb__list">
            {g.rows.map((r) => (
              <li key={r.threadId} title={r.reason}>
                {onOpen ? <button type="button" className="wb__link" onClick={() => onOpen(r.threadId)}>{r.subject}</button> : r.subject}
                <span className="wb__muted"> {r.sender} · {r.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  )
}

export function SendersResult({ view }: { view: SendersView }): React.JSX.Element {
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  return (
    <div>
      <p className="wb__lead">{view.total} senders in the last {view.windowDays} days, by kind.{view.unsorted > 0 ? ` ${view.unsorted} could not be placed yet.` : ''}</p>
      {view.groups.map((g) => (
        <details key={g.kind} className="wb__group" open={g.kind === 'suspicious' || g.kind === 'cold_outreach'}>
          <summary>{g.label} ({g.senders.length})</summary>
          <ul className="wb__list">{g.senders.map((r) => <li key={r.sender} title={r.reason}>{r.name ? `${r.name} ` : ''}<span className="wb__muted">{r.sender} · {r.threads} {r.threads === 1 ? 'thread' : 'threads'} · {r.reason}</span></li>)}</ul>
        </details>
      ))}
    </div>
  )
}

export function RulesResult({ view }: { view: RulesView }): React.JSX.Element {
  return (
    <div>
      <p className="wb__lead">{view.eligible} of {view.sampled} sampled filed messages may teach a rule (the rest may need action). {view.proposals.length} proposals, none applied.</p>
      <ul className="wb__list">
        {view.proposals.map((p) => (
          <li key={p.rule.id}>{p.rule.match.kind}: {matchText(p.rule.match)} → {p.folder}
            <span className="wb__muted"> · {p.examples} examples · {p.inboxHits} in the inbox now, {p.heldByGate} held back</span></li>
        ))}
      </ul>
    </div>
  )
}

export function DraftResult({ subject, draft, refused }: { subject: string; draft?: EmailReplyDraft; refused?: string }): React.JSX.Element {
  if (!draft) return <p role="status" className="wb__note">No draft: {refused}</p>
  return (
    <div>
      <p className="wb__lead">Draft reply to “{subject}”:</p>
      <pre className="wb__draft">{draft.body}</pre>
      <p className="wb__muted">Shown here only. It is not saved to Mail and not sent.</p>
    </div>
  )
}
