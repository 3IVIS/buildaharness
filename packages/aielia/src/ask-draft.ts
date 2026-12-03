// The in-progress answer of one structured question: the shared `ask_answers` part, typed with the harness's question and answer shapes.
import type { AskAnswer, AskQuestion, AskQuestionOption } from '@buildaharness/harness'
import { draftToAnswer as sharedDraftToAnswer, orderedOptions as sharedOrderedOptions, emptyDraft, type QuestionDraft } from '@buildaharness/runtime'

export { emptyDraft }
export type { QuestionDraft }

/** Recommended option(s) first, stable otherwise, so the same question lists its options in the same order on every surface. */
export function orderedOptions(question: AskQuestion): AskQuestionOption[] {
  return sharedOrderedOptions(question)
}

/** Collapses one question's draft into the wire AskAnswer shape, or null while still unanswered (INV-28). */
export function draftToAnswer(questionId: string, draft: QuestionDraft): AskAnswer | null {
  return sharedDraftToAnswer(questionId, draft)
}
