import { useState } from 'react'
import { approvalLabels, describePlannedActions, quotableRequest, type PlannedAction } from '@buildaharness/aielia'

interface Props {
  pendingMessage: string
  reason: string
  riskLevel?: string
  /** A staged write_file/run_shell_command/send_email/batch-research action's kind — see ChatEntry's
   * 'approval' doc comment. Takes precedence over riskLevel for the header label, the same
   * label the CLI prints (approvalLabels in turn-presentation.ts). */
  pendingActionKind?: 'write' | 'shell' | 'email' | 'batch' | 'revert' | 'external' | 'reminder' | 'web'
  resolution?: 'approved' | 'denied' | 'closed'
  /** Read-only sample (the /chat first-load demo): render an explanatory line instead of
   * live Approve/Deny buttons — a visitor with no key configured can't actually resolve it. */
  illustrative?: boolean
  /** What a message-level approval is about (empty: it could not be listed); absent for a staged action, whose reason is exact. */
  plannedActions?: PlannedAction[]
  /** Replaces the line under the list, for the recorded sample, whose list was not made this way. */
  plannedNote?: string
  onApprove: () => void
  onDeny: () => void
  /** Another turn is running, so this answer cannot be given yet. */
  approveOff?: boolean
  denyOff?: boolean
  /** The whole of a change that the question shows only the start of. */
  fullDetail?: () => Promise<string | undefined>
}

/** A staged action's reason is "<headline>\n<detail>": the headline names the action, the detail is the exact content (new-file text or a numbered diff), the command's cwd, or an email's fields. */
function splitReason(reason: string): { headline: string; detail: string | null } {
  const newline = reason.indexOf('\n')
  if (newline === -1) return { headline: reason, detail: null }
  const detail = reason.slice(newline + 1).replace(/\s+$/, '')
  return { headline: reason.slice(0, newline), detail: detail === '' ? null : detail }
}

// Numbered diff rows from formatWriteDiff look like "  12 +added" / "  12 -removed".
const DIFF_ROW = /^\s*\d+ ([+-])/

export function ApprovalCard({ pendingMessage, reason, riskLevel, pendingActionKind, resolution, illustrative, onApprove, onDeny, approveOff, denyOff, fullDetail, plannedActions, plannedNote }: Props): React.JSX.Element {
  const { headline, detail: short } = splitReason(reason)
  const [full, setFull] = useState<string | undefined>(undefined)
  const detail = full ?? short
  const cut = full === undefined && short !== null && short.endsWith('… (truncated)')
  const planned = plannedActions && describePlannedActions(plannedActions)
  const label = pendingActionKind ? approvalLabels(pendingActionKind).kindLabel : riskLevel
  return (
    <div className="approval-card">
      <div className="approval-card__header">
        {resolution === 'approved' ? 'Approved' : resolution === 'denied' ? 'Denied' : resolution === 'closed' ? 'Closed' : 'Needs approval'}{label ? ` — ${label}` : ''}
      </div>
      {pendingMessage && <blockquote className="approval-card__pending">{quotableRequest(pendingMessage)}</blockquote>}
      <div className="approval-card__reason">{headline}</div>
      {planned && (
        <div className="approval-card__planned">
          {planned.heading && (
            <>
              <div className="approval-card__planned-heading">{planned.heading}</div>
              <ol aria-label="Planned actions">
                {planned.items.map((text, i) => <li key={i}>{text}</li>)}
              </ol>
            </>
          )}
          <div className="approval-card__planned-note">{plannedNote ?? planned.note}</div>
        </div>
      )}
      {detail !== null && (
        <pre className="approval-card__detail" aria-label="Exact change">
          {detail.split('\n').map((line, i) => {
            const sign = DIFF_ROW.exec(line)?.[1]
            return <span key={i} className={sign === '+' ? 'approval-card__line--add' : sign === '-' ? 'approval-card__line--del' : undefined}>{line}{'\n'}</span>
          })}
        </pre>
      )}
      {cut && fullDetail && !resolution && (
        <button type="button" className="write__link approval-card__all" onClick={() => void fullDetail().then((text) => setFull(text), (error: unknown) => console.error('[could not read the whole change]', error))}>Show all of it</button>
      )}
      {illustrative ? (
        <div className="approval-card__resolution">
          This is a sample. Send your own message (if you have not yet, add a model in Settings ⚙ first) — a real
          high-risk request waits here until you approve it.
        </div>
      ) : resolution ? (
        <div className="approval-card__resolution">{resolution === 'approved' ? 'Approved.' : resolution === 'denied' ? 'Denied.' : 'Not carried out here.'}</div>
      ) : (
        <div className="approval-card__actions">
          <button type="button" onClick={onApprove} disabled={approveOff}>Approve</button>
          <button type="button" className="approval-card__deny" onClick={onDeny} disabled={denyOff}>Deny</button>
        </div>
      )}
    </div>
  )
}
