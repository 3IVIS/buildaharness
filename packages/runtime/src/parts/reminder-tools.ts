// The two reminder tools a model can call (`create_reminder`, `list_reminders`) and what running them does over a ReminderStore. The
// definitions and the store handling are here. Whether a "reminder" is really a fact about the person is the model's call, made from the tool
// description; no word list second-guesses it (removed 2026-12-09).
import type { ReminderStore } from '../reminders/reminder-store'
import type { ToolDefinition } from '../llm-client'
import { requireStringArg } from '../tool-args'

export const CREATE_REMINDER_TOOL: ToolDefinition = {
  name: 'create_reminder',
  description:
    'Create a reminder for something the user wants to be reminded to DO later (e.g. "remind me to call the ' +
    'dentist", "remind me to buy milk") — a to-do item. Do NOT use this for a durable fact about the user ' +
    '(their name, a preference, an allergy, where they live, ...); those are captured automatically elsewhere ' +
    'from the conversation and don\'t need — and shouldn\'t get — a reminder entry. If a message is a fact about ' +
    'the user rather than an action to take, just acknowledge it in your reply instead of calling this tool. ' +
    'Stores the raw text only — there is no due-date/time parsing yet, so this reminder will not surface as ' +
    '"due" anywhere until that lands.',
  input_schema: {
    type: 'object',
    properties: { text: { type: 'string', description: 'What to remind the user about.' } },
    required: ['text'],
  },
}

export const LIST_REMINDERS_TOOL: ToolDefinition = {
  name: 'list_reminders',
  description: 'List all reminders created so far for this user.',
  input_schema: { type: 'object', properties: {} },
}

export const REMINDER_TOOLS: ToolDefinition[] = [CREATE_REMINDER_TOOL, LIST_REMINDERS_TOOL]

/** Runs one reminder tool; the result is the text for the model. An unknown tool throws. */
export async function executeReminderToolWith(
  store: ReminderStore,
  toolName: string,
  input: Record<string, unknown>,
): Promise<string> {
  switch (toolName) {
    case 'create_reminder': {
      const text = requireStringArg(input, 'text')
      const record = await store.create(text, null)
      return `Reminder created: "${record.rawText}" (id ${record.id}).`
    }
    case 'list_reminders': {
      const all = await store.list()
      if (all.length === 0) return 'No reminders yet.'
      return all.map((r) => `- ${r.rawText}${r.done ? ' (done)' : ''}`).join('\n')
    }
    default:
      throw new Error(`Unknown reminder tool: ${toolName}`)
  }
}
