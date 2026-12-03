// How questions and their answers read as text (transcript, debug log, the harness's clarification_history): the shared `ask_answers` part,
// typed with the harness's question and response shapes.
import type { AskQuestion, AskResponse } from '@buildaharness/harness'
import { formatAskQuestions as sharedFormatAskQuestions, formatAskResponse as sharedFormatAskResponse } from '@buildaharness/runtime'

/** The user-visible text of a batch of structured questions: each question, then its numbered options. */
export function formatAskQuestions(questions: AskQuestion[]): string {
  return sharedFormatAskQuestions(questions)
}

/** Renders a full AskResponse as one transcript-ready message, shared by AskClarificationService and PlanDraftingService's nested-ask resolution. */
export function formatAskResponse(questions: AskQuestion[], response: AskResponse): string {
  return sharedFormatAskResponse(questions, response)
}
