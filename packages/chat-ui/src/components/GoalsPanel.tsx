import type { GoalGraphState, GoalThreadView } from '@buildaharness/aielia'
import { taskSummaryText, goalThreadRow, goalsPanelState } from '@buildaharness/runtime'
import { formatTimestamp } from '@buildaharness/runtime'
import { t } from '../messages/goals'

interface Props {
  /** Bound to assistant.getGoalGraphState(sessionId) — see App.tsx's handleOpenGoals. `null` means "still loading", distinct from an empty (but loaded) graph. */
  state: GoalGraphState | null
  onCancel: () => void
}

function TaskSummary({ tasks }: { tasks: GoalThreadView['tasks'] }): React.JSX.Element {
  return <span className="goals-panel__tasks">{taskSummaryText(tasks)}</span>
}

function ThreadRow({ thread }: { thread: GoalThreadView }): React.JSX.Element {
  const { badge, visibility, siblings } = goalThreadRow(thread)
  return (
    <li className="goals-panel__thread">
      <div className="goals-panel__thread-header">
        {/* One status badge: ACTIVE for the active thread (else its own status), so the same word never shows twice. */}
        {badge.active
          ? <span className="goals-panel__active-badge">{badge.text}</span>
          : <span className="goals-panel__status" data-status={thread.status}>{badge.text}</span>}
        {visibility && <span className="goals-panel__visibility" data-visibility={thread.visibility}>{visibility}</span>}
      </div>
      <div className="goals-panel__success-criteria">{thread.successCriteria}</div>
      {thread.suggestions && thread.suggestions.length > 0 && (
        <>
        <div className="goals-panel__suggestions-title">{t('ideas')}</div>
        <ul className="goals-panel__suggestions" aria-label={t('suggested')}>
          {thread.suggestions.map((sg) => (
            <li key={sg.description} title={sg.rationale}>
              {sg.description} <span className="goals-panel__suggestion-confidence" data-confidence={sg.confidence}>({t('confidence', { level: sg.confidence.toLowerCase() })})</span>
            </li>
          ))}
        </ul>
        </>
      )}
      <div className="goals-panel__thread-footer">
        <TaskSummary tasks={thread.tasks} />
        {siblings && <span className="goals-panel__siblings">{siblings}</span>}
        <span className="goals-panel__updated-at">{t('updated', { when: formatTimestamp(thread.updatedAt) })}</span>
      </div>
    </li>
  )
}

/**
 * R5's review surface (see plans/hierarchical_goal_tree_and_steering_plan.html Phase 7) — the GUI
 * equivalent of the CLI's `/goals`, both reading through the same `getGoalGraphState()` query
 * layer (goal-graph-service.ts) so the two surfaces never drift into two descriptions of the same
 * facts. Modeled on SettingsScreen's full-screen-swap header/body layout (like Diagnostics, this
 * queries the whole session's goal graph rather than one message), reusing SearchPanel's
 * back-button header pattern rather than the per-bubble "Sources" toggle.
 */
export function GoalsPanel({ state, onCancel }: Props): React.JSX.Element {
  return (
    <div className="goals-panel">
      <div className="goals-panel__header">
        <button type="button" className="goals-panel__back" onClick={onCancel}>← {t('back')}</button>
        <div className="goals-panel__title">{t('title')}</div>
      </div>

      <div className="goals-panel__body">
        {goalsPanelState(state) === 'loading' && <div className="goals-panel__empty">{t('loading')}</div>}
        {goalsPanelState(state) === 'empty' && (
          <div className="goals-panel__empty">{t('none')}</div>
        )}
        {state !== null && goalsPanelState(state) === 'threads' && (
          <ul className="goals-panel__threads">
            {state.threads.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
