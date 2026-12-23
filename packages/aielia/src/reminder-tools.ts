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
