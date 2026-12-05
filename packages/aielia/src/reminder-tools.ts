import type { ToolDefinition, ReminderStore } from '@buildaharness/runtime'
import { CREATE_REMINDER_TOOL, LIST_REMINDERS_TOOL, REMINDER_TOOLS, executeReminderToolWith } from '@buildaharness/runtime'
import { getFactMarkerPatterns, getRiskPatterns, testAny } from './lexical/patterns.js'
import { lexicalActive } from './lexical/lexical-mode.js'

// The definitions and the store handling are the shared `reminder_tools` part. What stays here is the judgement of what reads as a fact
// (the lexical pattern tables, off with lexicalMode `fact-markers`).
export { CREATE_REMINDER_TOOL, LIST_REMINDERS_TOOL, REMINDER_TOOLS }
export type { ToolDefinition }

const factPatterns = getFactMarkerPatterns()
// Reuses risk-classifier.ts's own reminderPattern (risk-patterns.json) instead of re-declaring an identical regex literal.
const REMINDER_REQUEST_MARKER = getRiskPatterns().reminderPattern.pattern

// lexicalMode fact-markers: with the family off nothing reads as fact-shaped, so the reminder is created. A health or dietary statement
// ("I'm allergic to shellfish") gets the same backstop an identity statement ("my name is...") has.
const isFactShaped = (t: string): boolean =>
  lexicalActive('fact-markers') && (testAny(factPatterns.factMarkers, t) || testAny(factPatterns.healthOrDietaryMarkers, t))

export async function executeReminderTool(
  store: ReminderStore,
  toolName: string,
  input: Record<string, unknown>,
  sourceUserMessage?: string,
): Promise<string> {
  return executeReminderToolWith(store, { isFactShaped, isReminderRequest: (m) => REMINDER_REQUEST_MARKER.test(m) }, toolName, input, sourceUserMessage)
}
