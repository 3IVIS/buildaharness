import { localDateTime, reminderLine } from '@buildaharness/runtime'
import type { ToolDefinition, ReminderStore } from '@buildaharness/runtime'
import { CREATE_REMINDER_TOOL, LIST_REMINDERS_TOOL, REMINDER_TOOLS, executeReminderToolWith } from '@buildaharness/runtime'

// The definitions and the store handling are the shared `reminder_tools` part. No word list decides whether a "reminder" is really a fact
// about the user: the tool description tells the model, and memory capture is the classifier's (removed 2026-12-09).
export { CREATE_REMINDER_TOOL, LIST_REMINDERS_TOOL, REMINDER_TOOLS }
export type { ToolDefinition }

export async function executeReminderTool(
  store: ReminderStore,
  toolName: string,
  input: Record<string, unknown>,
  clock?: () => Date,
): Promise<string> {
  return executeReminderToolWith(store, toolName, input, clock)
}

/** What the person is asked to approve when a reminder was proposed after outside content had been read in the turn. */
export function reminderApprovalReason(p: { text: string; due?: string }): string {
  const due = p.due ? ` (due ${localDateTime(new Date(p.due))})` : ''
  return `Proposes saving a reminder${due}:\n  "${reminderLine(p.text)}"\nAsked because this turn read content from outside (a web page, file, command or tool), which may have suggested it.`
}
