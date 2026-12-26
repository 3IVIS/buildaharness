import './workbench.css'
import type { CatchUpView, EmailReplyDraft, RuleProposal, SendersView, SpamView } from '@buildaharness/aielia'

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
      {view.rows.length} probably spam, {view.unsure} unsure, {view.notSpam} not spam of {view.threads} {view.threads === 1 ? 'thread' : 'threads'} (last {view.windowDays} days).
      {view.rows.length > 0 ? ' They are listed above your messages. ' : ' '}Nothing was moved.{view.failedCalls > 0 ? ' Some threads could not be checked (the AI gave no usable answer). Run it again.' : ''} A company&apos;s newsletter is never called spam: only suspicious senders and unsolicited sales are candidates.
    </p>
  )
}

export function SendersResult({ view }: { view: SendersView }): React.JSX.Element {
  if (view.note) return <p role="status" className="wb__note">{view.note}</p>
  return (
    <div>
      <p className="wb__lead">{view.total} {view.total === 1 ? 'sender' : 'senders'} in the last {view.windowDays} {view.windowDays === 1 ? 'day' : 'days'}, by kind.{view.unsorted > 0 ? ` ${view.unsorted} could not be placed yet.` : ''}</p>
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
      <p className="wb__lead">{view.sampled === 0 ? 'There is no filed mail to learn rules from yet.' : `${view.eligible} of ${view.sampled} sampled filed messages may teach a rule (the rest may need action). ${view.proposals.length} ${view.proposals.length === 1 ? 'proposal' : 'proposals'}, none applied.`}</p>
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
      {draft.gaps.length > 0 && <p className="wb__muted">To fill in before it can be sent: {draft.gaps.map((g) => g.question).join('; ')}</p>}
      <p className="wb__muted">{draft.facts.state === 'checked'
        ? `Facts checked against the thread: ${draft.flags.length ? `${draft.flags.length} not backed by it, marked in the text.` : 'nothing unbacked found.'}`
        : draft.facts.state === 'skipped' ? `Facts not checked: ${draft.facts.reason ?? ''}` : `Facts could NOT be checked: ${draft.facts.reason ?? ''}`}</p>
      <p className="wb__muted">Shown here only. It is not saved to Mail and not sent.</p>
    </div>
  )
}
