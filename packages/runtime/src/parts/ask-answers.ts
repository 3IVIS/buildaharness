// Answering structured questions (the ask-question mechanism, ADR 006): the in-progress answer of one question, shared by every surface that
// asks, how a question's options are ordered, how the draft becomes the answer that is sent, and how questions and answers read as text.
// Generic over the app's question and answer types: they are read by their fields only, so the harness's own types fit without being imported.

export interface QuestionOptionLike {
  label: string
  description?: string
  recommended?: boolean
}

export interface QuestionLike<O extends QuestionOptionLike = QuestionOptionLike> {
  id: string
  question: string
  options?: O[]
}

/** The answer that is sent: one of three kinds. */
export type AnswerLike =
  | { questionId: string; kind: 'selected'; selectedLabels: string[] }
  | { questionId: string; kind: 'selected_with_edit'; selectedLabels: string[]; editText: string }
  | { questionId: string; kind: 'free_text'; freeText: string }

/**
 * One question's in-progress answer. Kept apart from the answer itself so a person can flip between picking an option and typing free text
 * without losing whichever they touched last; `draftToAnswer` collapses it.
 */
export interface QuestionDraft {
  selectedLabels: string[]
  editText: string
  freeText: string
  /** Only a card sets this: it hides the note field without clearing the text, so `false` means "ignore editText". Unset, a non-empty editText counts. */
  showEdit?: boolean
}

export function emptyDraft(): QuestionDraft {
  return { selectedLabels: [], editText: '', freeText: '' }
}

/** Recommended option(s) first, stable otherwise, so the same question lists its options in the same order on every surface. */
export function orderedOptions<O extends QuestionOptionLike>(question: { options?: O[] }): O[] {
  const options = question.options ?? []
  return options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => Number(b.option.recommended ?? false) - Number(a.option.recommended ?? false) || a.index - b.index)
    .map(({ option }) => option)
}

/** The draft as the answer that is sent, or null while it is still unanswered. */
export function draftToAnswer(questionId: string, draft: QuestionDraft): AnswerLike | null {
  if (draft.selectedLabels.length > 0) {
    return draft.showEdit !== false && draft.editText.trim()
      ? { questionId, kind: 'selected_with_edit', selectedLabels: draft.selectedLabels, editText: draft.editText.trim() }
      : { questionId, kind: 'selected', selectedLabels: draft.selectedLabels }
  }
  if (draft.freeText.trim()) return { questionId, kind: 'free_text', freeText: draft.freeText.trim() }
  return null
}

/** One answer as a short line: the question (or its id), then what was chosen, noted or typed. */
export function formatAnswerLine(question: Pick<QuestionLike, 'question'> | undefined, answer: AnswerLike): string {
  const label = question?.question ?? answer.questionId
  switch (answer.kind) {
    case 'selected':
      return `${label}: ${answer.selectedLabels.join(', ')}`
    case 'selected_with_edit':
      return `${label}: ${answer.selectedLabels.join(', ')} (note: ${answer.editText})`
    case 'free_text':
      return `${label}: ${answer.freeText}`
  }
}

/** The text of a batch of questions: each question, then its numbered options. What a person was actually asked, for a log or a judge. */
export function formatAskQuestions(questions: readonly QuestionLike[]): string {
  return questions
    .map((q) => [`QUESTION: ${q.question}`, ...(q.options ?? []).map((o, i) => `  ${i + 1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`)].join('\n'))
    .join('\n')
}

/** A whole response as one transcript-ready message, one line per answer, each beside its question. */
export function formatAskResponse(questions: readonly QuestionLike[], response: { answers: readonly AnswerLike[] }): string {
  const byId = new Map(questions.map((q) => [q.id, q]))
  return response.answers.map((a) => formatAnswerLine(byId.get(a.questionId), a)).join('\n')
}
