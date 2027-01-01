import { useState } from 'react'
import './workbench.css'
import type { CatchUpView, EmailReplyDraft, RuleProposal, SavedRule, SendersView, SpamView } from '@buildaharness/aielia'

/**
 * How the review tasks answer, drawn inside a chat message of the Aielia column. Everything here reads: nothing is moved, saved to Mail or sent,
 * and spam and rules are proposals. Text from mail (subjects, reasons, names) is only ever rendered as text.
 */

export interface RulesView { proposals: RuleProposal[]; saved: SavedRule[]; filed: number; sampled: number; eligible: number }
/** The owner's yes and no to a rule. Each answers with the rules then saved. */
export interface RuleKeeper { use(id: string): Promise<SavedRule[]>; remove(id: string): Promise<SavedRule[]> }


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

export function RulesResult({ view, keeper }: { view: RulesView; keeper?: RuleKeeper }): React.JSX.Element {
  const [saved, setSaved] = useState(view.saved)
  const [used, setUsed] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<string>()
  const act = (work: () => Promise<SavedRule[]>, done?: string): void => {
    setFailed(undefined)
    void work().then((now) => { setSaved(now); if (done) setUsed((u) => new Set(u).add(done)) }, (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)))
  }
  const open = view.proposals.filter((p) => !used.has(p.rule.id))
  return (
    <div>
      <p className="wb__lead">{view.sampled === 0 ? 'There is no filed mail to learn rules from yet.' : `Looked at ${view.sampled} filed ${view.sampled === 1 ? 'message' : 'messages'}. ${view.proposals.length} ${view.proposals.length === 1 ? 'rule' : 'rules'} proposed.`}</p>
      <ul className="wb__list">
        {open.map((p) => (
          <li key={p.rule.id}>{p.text}
            <span className="wb__muted"> {p.examples} examples · {p.inboxHits} in the inbox now{p.heldByGate > 0 ? `, ${p.heldByGate} held back` : ''}</span>
            {keeper && <> <button type="button" className="wb__link" onClick={() => act(() => keeper.use(p.rule.id), p.rule.id)}>Use this rule</button></>}</li>
        ))}
      </ul>
      {saved.length > 0 && (
        <>
          <p className="wb__lead">Your rules. They are used when you ask to file informational mail.</p>
          <ul className="wb__list">
            {saved.map((r) => <li key={r.id}>{r.text}{keeper && <> <button type="button" className="wb__link" onClick={() => act(() => keeper.remove(r.id))}>Remove</button></>}</li>)}
          </ul>
        </>
      )}
      {failed && <p className="wb__note" role="alert">{failed}</p>}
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
