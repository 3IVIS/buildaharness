import { useId } from 'react'
import { useDraft } from '../shared-ui/drafts'
import type { AssistantTurnResult, PlanApprovalEdits } from '@buildaharness/aielia'
import { t } from '../messages/plan-approval'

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
        ? t('declined')
        : resolution === 'approved_with_edits'
          ? t('approvedWithEdits')
          : resolution === 'approved_trusted'
            ? t('approvedTrusted')
            : t('approved')
    return (
      <div className="plan-approval-card plan-approval-card--resolved">
        <div className="plan-approval-card__header">{t('planNamed', { name: planApproval.templateName ?? t('custom') })}</div>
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
      <div className="plan-approval-card__header">{t('awaiting', { name: planApproval.templateName ?? t('custom') })}</div>
      {planApproval.rationale && <div className="plan-approval-card__rationale">{planApproval.rationale}</div>}
      <div className="plan-approval-card__criteria">{t('success', { criteria: planApproval.successCriteria })}</div>
      <ul className="plan-approval-card__tasks">
        {planApproval.tasks.map((task) => (
          <li key={task.id} className={`plan-approval-card__task${cancelled.has(task.id) ? ' plan-approval-card__task--cancelled' : ''}`}>
            {editing && (
              <label className="plan-approval-card__drop">
                <input type="checkbox" checked={cancelled.has(task.id)} onChange={() => toggleCancel(task.id)} aria-label={t('dropTask', { id: task.id })} />
                {t('drop')}
              </label>
            )}
            {editing && !cancelled.has(task.id) ? (
              <input
                type="text"
                aria-label={t('task', { id: task.id })}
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
        <button type="button" className="plan-approval-card__graph-link" onClick={onViewGraph}>{t('viewGraph')}</button>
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
            <button type="button" onClick={handleConfirmEdits} disabled={busy}>{t('confirmEdits')}</button>
            <button type="button" className="plan-approval-card__secondary" onClick={kept.clear}>
              {t('cancelEdits')}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onApprove} disabled={busy}>{t('approve')}</button>
            <button type="button" className="plan-approval-card__secondary" onClick={() => setEditing(true)}>{t('approveWithEdits')}</button>
            {/* P10 of the internal plan — a secondary, non-default choice. It covers every file write, command and email proposed
               while the plan's steps run, not only what the plan shows (turn-stages.ts), and the words here must say that. */}
            <button type="button" className="plan-approval-card__secondary" onClick={onApproveTrusted} disabled={busy}>
              {t('approveTrusted')}
            </button>
            <button type="button" className="plan-approval-card__decline" onClick={onDecline} disabled={busy}>{t('decline')}</button>
          </>
        )}
      </div>
    </div>
  )
}
