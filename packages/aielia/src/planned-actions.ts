// The actions a message-level approval is about. Nothing has run when that approval is asked, so this is what the classifier read from
// the message as intended, never a record of calls; staged files, commands and emails are shown exactly, by their own reasons.
// Shared by the CLI and chat-ui. No node:* and no DOM imports.

/** `reminder` is told apart because reminders are the one change made without its own approval: the list bounds how many may be set. */
export interface PlannedAction {
  kind: 'reminder' | 'other'
  text: string
}

export const MAX_PLANNED_ACTIONS = 20
const MAX_TEXT = 200

export const PLANNED_ACTIONS_HEADING = 'What Aielia intends to do:'
export const PLANNED_ACTIONS_NOTE =
  'Read from your message; nothing has run yet. Files, commands and emails are shown again before they run, and no more reminders are set than are listed here.'
export const NO_PLANNED_ACTIONS_NOTE =
  'Aielia could not list the actions in advance. Approving covers the request as written; files, commands and emails are still shown before they run.'
export const BEYOND_PLAN_NOTICE = 'Not done: a reminder beyond the list you approved was not set. Ask for it if you want it.'

/** Reads the model's answer: a malformed entry is dropped, anything else unusable gives an empty list (the approval is asked either way). */
export function readPlannedActions(value: unknown): PlannedAction[] {
  if (!Array.isArray(value)) return []
  const actions: PlannedAction[] = []
  for (const entry of value as { kind?: unknown; text?: unknown }[]) {
    if (typeof entry?.text !== 'string') continue
    // One line each: a line break or control character in the text must not look like another entry or another line of the card.
    const text = entry.text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()
    if (!text) continue
    actions.push({ kind: entry.kind === 'reminder' ? 'reminder' : 'other', text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text })
    if (actions.length === MAX_PLANNED_ACTIONS) break
  }
  return actions
}

/** How many reminders the person is shown, or undefined when no list was shown (no bound then). */
export function plannedReminderCount(actions: readonly PlannedAction[] | undefined): number | undefined {
  return actions?.length ? actions.filter((a) => a.kind === 'reminder').length : undefined
}

export interface PlannedActionsView {
  heading?: string
  items: string[]
  note: string
}

export function describePlannedActions(actions: readonly PlannedAction[]): PlannedActionsView {
  return actions.length
    ? { heading: PLANNED_ACTIONS_HEADING, items: actions.map((a) => a.text), note: PLANNED_ACTIONS_NOTE }
    : { items: [], note: NO_PLANNED_ACTIONS_NOTE }
}

/** The approval question as plain text: what the CLI prints, and what either surface records of a declined request. */
export function approvalReasonWithPlan(reason: string, actions: readonly PlannedAction[] | undefined): string {
  if (!actions) return reason
  const { heading, items, note } = describePlannedActions(actions)
  return [reason, ...(heading ? [heading] : []), ...items.map((text, i) => `  ${i + 1}. ${text}`), note].join('\n')
}

/** The reminders an approved list still allows; `exceeded` once one beyond it was refused. */
export interface ReminderAllowance {
  left: number
  exceeded?: boolean
}
