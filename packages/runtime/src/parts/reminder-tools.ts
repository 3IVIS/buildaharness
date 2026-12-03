// The two reminder tools a model can call (`create_reminder`, `list_reminders`) and what running them does over a ReminderStore. The
// definitions and the store handling are here. The judgement that a "reminder" is really a fact about the person is the app's: it passes
// `isFactShaped`, and `isReminderRequest` for the case where the whole message holds a to-do next to an unrelated fact.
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

export interface ReminderJudgements {
  /** Whether a text reads as a durable fact about the person rather than a to-do. */
  isFactShaped: (text: string) => boolean
  /** Whether a message holds a reminder request of its own. */
  isReminderRequest: (message: string) => boolean
}

/**
 * Runs one reminder tool. `sourceUserMessage` is the turn's raw user message, used only for the fact-shaped guard, never stored: a model
 * rewords text before calling a tool ("I'm allergic to peanuts, please remember that" becomes "User is allergic to peanuts"), which would
 * dodge a check of `text` alone. A message is treated as a fact only when it has no reminder request of its own, so "I'm vegetarian, so
 * please remind me to check the menu" still creates the reminder. An unknown tool throws.
 */
export async function executeReminderToolWith(
  store: ReminderStore,
  judgements: ReminderJudgements,
  toolName: string,
  input: Record<string, unknown>,
  sourceUserMessage?: string,
): Promise<string> {
  switch (toolName) {
    case 'create_reminder': {
      const text = requireStringArg(input, 'text')
      const sourceIsFactOnly = sourceUserMessage !== undefined && !judgements.isReminderRequest(sourceUserMessage) && judgements.isFactShaped(sourceUserMessage)
      if (judgements.isFactShaped(text) || sourceIsFactOnly) {
        return `Not created as a reminder — this reads as a fact about the user, not a to-do, and is already captured separately. Just acknowledge it in your reply; no reminder is needed.`
      }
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
