import { useId } from 'react'
import { useDraft } from '../shared-ui/drafts'
import type { AssistantTurnResult, PlanApprovalEdits } from '@buildaharness/aielia'

type PlanApprovalSnapshot = NonNullable<AssistantTurnResult['planApproval']>

interface Props {
  /** Where edits being typed are kept while the card is away. */
  draftKey?: string
  planApproval: PlanApprovalSnapshot
  resolution?: 'approved' | 'approved_trusted' | 'approved_with_edits' | 'declined'
  onApprove: () => void
  onApproveTrusted: () => void
  onApproveWithEdits: (edits: PlanApprovalEdits) => void
  onDecline: () => void
  /** Set only when planGraphMode is enabled: previews the plan's shape before approving. */
  onViewGraph?: () => void
  /** Another turn is running, so the plan cannot be answered yet. */
  busy?: boolean
}

interface Edits { editing: boolean; cancelled: string[]; edited: Record<string, string> }
const NO_EDITS: Edits = { editing: false, cancelled: [], edited: {} }

/**
 * P7 of the internal plan — the interactive counterpart to
 * `AssistantTurnResult.status === 'needs_plan_approval'` (P2's mandatory whole-plan approval
 * gate). Mirrors AskQuestionCard's "in-progress draft state, separate from the wire shape until
 * submit" pattern: `cancelled`/`edited` here is local UI state, collapsed into a
 * `PlanApprovalEdits` only when the user actually confirms edits, never sent implicitly.
 */
export function PlanApprovalCard({ draftKey, planApproval, resolution, onApprove, onApproveTrusted, onApproveWithEdits, onDecline, onViewGraph, busy }: Props): React.JSX.Element {
  const own = useId()
  const kept = useDraft<Edits>(draftKey ?? own, NO_EDITS, { memoryOnly: draftKey === undefined })
  const { editing, edited } = kept.value
  const cancelled = new Set(kept.value.cancelled)
  const setEditing = (on: boolean): void => kept.set({ ...kept.value, editing: on })

  if (resolution) {
    const label =
      resolution === 'declined'
        ? 'Declined.'
        : resolution === 'approved_with_edits'
          ? 'Approved with edits.'
          : resolution === 'approved_trusted'
            ? "Approved — won't re-prompt for this plan's disclosed actions."
            : 'Approved.'
    return (
      <div className="plan-approval-card plan-approval-card--resolved">
        <div className="plan-approval-card__header">Plan {planApproval.templateName ?? '(custom)'}</div>
        <div className="plan-approval-card__resolution">{label}</div>
      </div>
    )
  }

  function toggleCancel(taskId: string): void {
    const next = new Set(cancelled)
    if (next.has(taskId)) next.delete(taskId)
    else next.add(taskId)
    kept.set({ ...kept.value, cancelled: [...next] })
  }

  function handleConfirmEdits(): void {
    const edits: PlanApprovalEdits = {
      cancelTaskIds: cancelled.size > 0 ? [...cancelled] : undefined,
      editedTasks: Object.entries(edited)
        .filter(([id, description]) => description.trim().length > 0 && !cancelled.has(id))
        .map(([id, description]) => ({ id, description: description.trim() })),
    }
    onApproveWithEdits(edits)
  }

  return (
    <div className="plan-approval-card" data-testid="plan-approval-card">
      <div className="plan-approval-card__header">Plan awaiting approval — {planApproval.templateName ?? '(custom)'}</div>
      {planApproval.rationale && <div className="plan-approval-card__rationale">{planApproval.rationale}</div>}
      <div className="plan-approval-card__criteria">Success criteria: {planApproval.successCriteria}</div>
      <ul className="plan-approval-card__tasks">
        {planApproval.tasks.map((task) => (
          <li key={task.id} className={`plan-approval-card__task${cancelled.has(task.id) ? ' plan-approval-card__task--cancelled' : ''}`}>
            {editing && (
              <label className="plan-approval-card__drop">
                <input type="checkbox" checked={cancelled.has(task.id)} onChange={() => toggleCancel(task.id)} aria-label={`Drop task ${task.id}`} />
                Drop
              </label>
            )}
            {editing && !cancelled.has(task.id) ? (
              <input
                type="text"
                aria-label={`Task ${task.id}`}
                className="plan-approval-card__task-edit"
                value={edited[task.id] ?? task.description}
                onChange={(e) => kept.set({ ...kept.value, edited: { ...edited, [task.id]: e.target.value } })}
              />
            ) : (
              <span className="plan-approval-card__task-description">{task.description}</span>
            )}
            {task.riskLevel && <span className={`plan-approval-card__risk plan-approval-card__risk--${task.riskLevel.toLowerCase()}`}>{task.riskLevel}</span>}
          </li>
        ))}
      </ul>
      {onViewGraph && (
        <button type="button" className="plan-approval-card__graph-link" onClick={onViewGraph}>View as graph</button>
      )}
      {planApproval.reviewNotes && planApproval.reviewNotes.length > 0 && (
        <ul className="plan-approval-card__review-notes">
          {planApproval.reviewNotes.map((note: string, i: number) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}
      <div className="plan-approval-card__actions">
        {editing ? (
          <>
            <button type="button" onClick={handleConfirmEdits} disabled={busy}>Confirm edits &amp; approve</button>
            <button type="button" className="plan-approval-card__secondary" onClick={kept.clear}>
              Cancel edits
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onApprove} disabled={busy}>Approve</button>
            <button type="button" className="plan-approval-card__secondary" onClick={() => setEditing(true)}>Approve with edits</button>
            {/* P10 of the internal plan — deliberately worded and styled
               as a secondary, non-default choice (never the plan's only or primary approve
               control): opting in narrows nothing about what the plan discloses, only whether
               each of its own already-shown actions re-prompts individually while it runs. */}
            <button type="button" className="plan-approval-card__secondary" onClick={onApproveTrusted} disabled={busy}>
              Approve &amp; don&apos;t re-prompt for actions this plan already discloses
            </button>
            <button type="button" className="plan-approval-card__decline" onClick={onDecline} disabled={busy}>Decline</button>
          </>
        )}
      </div>
    </div>
  )
}
