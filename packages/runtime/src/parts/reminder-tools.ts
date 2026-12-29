// The two reminder tools a model can call (`create_reminder`, `list_reminders`) and what running them does over a ReminderStore. The
// definitions and the store handling are here. Whether a "reminder" is really a fact about the person is the model's call, made from the tool
// description; no word list second-guesses it (removed 2026-12-09).
import type { ReminderStore } from '../reminders/reminder-store'
import type { ToolDefinition } from '../llm-client'
import { requireStringArg } from '../tool-args'
import { oneLine } from '../terminal-text'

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

const two = (n: number): string => String(n).padStart(2, '0')

/** A local date and time as the model is shown it and asked to give it: 2026-03-06T09:00. */
export const localDateTime = (at: Date): string => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`

/**
 * The reminder tools for an app that shows due reminders: `create_reminder` also takes the time, which the model works out from what the
 * person said, so it is told the time now. The app must pass the same clock to `executeReminderToolWith`.
 */
export function reminderToolsWithClock(now: Date): ToolDefinition[] {
  const day = now.toLocaleDateString('en-US', { weekday: 'long' })
  return [
    {
      ...CREATE_REMINDER_TOOL,
      description:
        CREATE_REMINDER_TOOL.description!.split('Stores the raw text only')[0] +
        `It is now ${day}, ${localDateTime(now)} (the person's local time). Give "due" whenever the person said or clearly meant a time; for a day with no hour use 09:00. ` +
        'Leave it out when they gave no time. A reminder is shown when it is due while Aielia is open, or the next time it is opened.',
      input_schema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'What to remind the user about.' },
          due: { type: 'string', description: 'When, as local YYYY-MM-DDTHH:MM.' },
        },
        required: ['text'],
      },
    },
    LIST_REMINDERS_TOOL,
  ]
}

/** `due` as the stored ISO time; throws the reason for the model when it cannot be read or has passed. */
function readDue(due: unknown, now: Date): string | null {
  if (due === undefined || due === null || due === '') return null
  const at = typeof due === 'string' ? new Date(due) : new Date(Number.NaN)
  if (Number.isNaN(at.getTime())) throw new Error('"due" must be a local date and time such as 2026-03-06T09:00.')
  if (at.getTime() <= now.getTime()) throw new Error(`That time has passed (it is now ${localDateTime(now)}). Give a future time.`)
  return at.toISOString()
}

/** A reminder's text as one line: it is shown to models and people again later, so it must not be able to start a line of its own. */
export const reminderLine = (text: string): string => oneLine(text.replace(/[\s\u0085]+/g, ' ')).trim()

/** What `create_reminder` was asked to keep, checked: the text as one line and the due time (with a clock). Throws the reason for the model. */
export function reminderFields(input: Record<string, unknown>, clock?: () => Date): { text: string; due: string | null } {
  return { text: reminderLine(requireStringArg(input, 'text')), due: clock ? readDue(input.due, clock()) : null }
}

/** Runs one reminder tool; the result is the text for the model. An unknown tool throws. With a clock, a due time is kept. */
export async function executeReminderToolWith(
  store: Pick<ReminderStore, 'create' | 'list'>,
  toolName: string,
  input: Record<string, unknown>,
  clock?: () => Date,
): Promise<string> {
  switch (toolName) {
    case 'create_reminder': {
      const { text, due } = reminderFields(input, clock)
      const record = await store.create(text, due)
      const when = record.dueAt ? `, due ${localDateTime(new Date(record.dueAt))}` : ''
      return `Reminder created: "${record.rawText}"${when} (id ${record.id}).`
    }
    case 'list_reminders': {
      const all = await store.list()
      if (all.length === 0) return 'No reminders yet.'
      return all.map((r) => `- ${reminderLine(r.rawText)}${r.dueAt ? ` (due ${localDateTime(new Date(r.dueAt))})` : ''}${r.done ? ' (done)' : ''}`).join('\n')
    }
    default:
      throw new Error(`Unknown reminder tool: ${toolName}`)
  }
}
