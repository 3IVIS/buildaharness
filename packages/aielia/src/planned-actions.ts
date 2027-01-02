// The actions a message-level approval is about. Nothing has run when that approval is asked, so this is what the classifier read from
// the message as intended, never a record of calls; staged files, commands and emails are shown exactly, by their own reasons.
// Shared by the CLI and chat-ui. No node:* and no DOM imports.
import { messages } from '@buildaharness/runtime/i18n'

/** `reminder` is told apart because reminders are the one change made without its own approval: the list bounds how many may be set. */
export interface PlannedAction {
  kind: 'reminder' | 'other'
  text: string
  /** On the last listed entry only, when the list was cut: how many entries are not shown, and how many of those are reminders. */
  cut?: { actions: number; reminders: number }
}

export const MAX_PLANNED_ACTIONS = 20
const MAX_TEXT = 200

const english = {
  heading: 'What Aielia intends to do:',
  note: 'Read from your message; nothing has run yet. Files, commands and emails are shown again before they run, and no more reminders are set than are listed here.',
  noListNote: 'Aielia could not list the actions in advance. Approving covers the request as written; files, commands and emails are still shown before they run.',
  beyondPlan: 'Not done: a reminder beyond the list you approved was not set. Ask for it if you want it.',
  cut: { one: 'This list is cut: {count} more action is not shown.', other: 'This list is cut: {count} more actions are not shown.' },
  cutReminders: { one: '{count} reminder among them will not be set.', other: '{count} reminders among them will not be set.' },
}
const t = messages('aielia.planned-actions', english)

export const PLANNED_ACTIONS_HEADING = english.heading
export const PLANNED_ACTIONS_NOTE = english.note
export const NO_PLANNED_ACTIONS_NOTE = english.noListNote
export const BEYOND_PLAN_NOTICE = english.beyondPlan
/** The same notice in the language in use, for the reply a person reads. */
export const beyondPlanNotice = (): string => t('beyondPlan')

/** Reads the model's answer: a malformed entry is dropped, anything else unusable gives an empty list (the approval is asked either way). */
export function readPlannedActions(value: unknown): PlannedAction[] {
  if (!Array.isArray(value)) return []
  const actions: PlannedAction[] = []
  for (const entry of value as { kind?: unknown; text?: unknown }[]) {
    if (typeof entry?.text !== 'string') continue
    // One line each: a line break or control character in the text must not look like another entry or another line of the card.
    const text = entry.text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()
    if (!text) continue
    if (actions.length === MAX_PLANNED_ACTIONS) {
      const last = actions[MAX_PLANNED_ACTIONS - 1]!
      last.cut = { actions: (last.cut?.actions ?? 0) + 1, reminders: (last.cut?.reminders ?? 0) + (entry.kind === 'reminder' ? 1 : 0) }
      continue
    }
    actions.push({ kind: entry.kind === 'reminder' ? 'reminder' : 'other', text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text })
  }
  return actions
}

/** How many reminders the person is shown, or undefined when no list was shown (no bound then). */
export function plannedReminderCount(actions: readonly PlannedAction[] | undefined): number | undefined {
  return actions?.length ? actions.filter((a) => a.kind === 'reminder').length : undefined
}

/** What the card says above its note when the list was cut. */
function cutNotice({ actions, reminders }: { actions: number; reminders: number }): string {
  const more = t('cut', { count: actions })
  return reminders ? `${more} ${t('cutReminders', { count: reminders })}` : more
}

export interface PlannedActionsView {
  heading?: string
  items: string[]
  note: string
}

export function describePlannedActions(actions: readonly PlannedAction[]): PlannedActionsView {
  const cut = actions.at(-1)?.cut
  return actions.length
    ? { heading: t('heading'), items: actions.map((a) => a.text), note: cut ? `${cutNotice(cut)} ${t('note')}` : t('note') }
    : { items: [], note: t('noListNote') }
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
