import type { GoalGraphState, GoalThreadView } from '@buildaharness/aielia'
import { goalVisibilityLabel, taskSummaryText, threadBadge, siblingsLabel, goalsPanelState } from '@buildaharness/runtime'
import { formatTimestamp } from '../format-timestamp'

interface Props {
  /** Bound to assistant.getGoalGraphState(sessionId) — see App.tsx's handleOpenGoals. `null` means "still loading", distinct from an empty (but loaded) graph. */
  state: GoalGraphState | null
  onCancel: () => void
}

function TaskSummary({ tasks }: { tasks: GoalThreadView['tasks'] }): React.JSX.Element {
  return <span className="goals-panel__tasks">{taskSummaryText(tasks)}</span>
}

function ThreadRow({ thread }: { thread: GoalThreadView }): React.JSX.Element {
  return (
    <li className="goals-panel__thread">
      <div className="goals-panel__thread-header">
        {/* One status badge: ACTIVE for the active thread (else its own status), so the same word never shows twice. */}
        {threadBadge(thread).active
          ? <span className="goals-panel__active-badge">{threadBadge(thread).text}</span>
          : <span className="goals-panel__status" data-status={thread.status}>{threadBadge(thread).text}</span>}
        {goalVisibilityLabel(thread.visibility) && (
          <span className="goals-panel__visibility" data-visibility={thread.visibility}>{goalVisibilityLabel(thread.visibility)}</span>
        )}
      </div>
      <div className="goals-panel__success-criteria">{thread.successCriteria}</div>
      {thread.suggestions && thread.suggestions.length > 0 && (
        <ul className="goals-panel__suggestions" aria-label="Suggested next steps">
          {thread.suggestions.map((sg) => (
            <li key={sg.description} title={sg.rationale}>
              <span className="goals-panel__suggestion-confidence" data-confidence={sg.confidence}>{sg.confidence}</span> {sg.description}
            </li>
          ))}
        </ul>
      )}
      <div className="goals-panel__thread-footer">
        <TaskSummary tasks={thread.tasks} />
        {siblingsLabel(thread.relationToSiblings, thread.siblingIds) && (
          <span className="goals-panel__siblings">{siblingsLabel(thread.relationToSiblings, thread.siblingIds)}</span>
        )}
        <span className="goals-panel__updated-at">updated {formatTimestamp(thread.updatedAt)}</span>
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
        <button type="button" className="goals-panel__back" onClick={onCancel}>← Back</button>
        <div className="goals-panel__title">Goals</div>
      </div>

      <div className="goals-panel__body">
        {goalsPanelState(state) === 'loading' && <div className="goals-panel__empty">Loading…</div>}
        {goalsPanelState(state) === 'empty' && (
          <div className="goals-panel__empty">No goal threads yet.</div>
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
