import { useId, useState } from 'react'
import { useDraft } from '../shared-ui/drafts'
import { emptyDraft, orderedOptions, draftToAnswer, type AskAnswer, type AskQuestion, type AskResponse, type QuestionDraft } from '@buildaharness/aielia'
import { t } from '../messages/ask-question'

interface Props {
  /** Where an answer being typed is kept while the card is away. */
  draftKey?: string
  questions: AskQuestion[]
  resolution?: 'answered'
  /** Set alongside `resolution: 'answered'` — see ChatEntry's 'clarification' doc comment. */
  answer?: AskResponse
  onSubmit: (response: AskResponse) => void
  /** Another turn is running: the answer is typed now and sent afterwards. */
  busy?: boolean
}

/** Short, human-readable line for the resolved (already-submitted) view — the answer summary counterpart of ApprovalCard's "Approved."/"Denied." line. */
function summarizeAnswer(answer: AskAnswer | undefined): string {
  if (!answer) return t('noAnswer')
  switch (answer.kind) {
    case 'selected':
      return answer.selectedLabels.join(', ')
    case 'selected_with_edit':
      return t('withNote', { choices: answer.selectedLabels.join(', '), note: answer.editText })
    case 'free_text':
      return answer.freeText
  }
}

export function AskQuestionCard({ draftKey, questions, resolution, answer, onSubmit, busy }: Props): React.JSX.Element {
  const [index, setIndex] = useState(0)
  const none: Record<string, QuestionDraft> = Object.fromEntries(questions.map((q) => [q.id, { ...emptyDraft(), showEdit: false }]))
  const own = useId()
  const kept = useDraft<Record<string, QuestionDraft>>(draftKey ?? own, none, { memoryOnly: draftKey === undefined })
  const drafts = kept.value
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null)

  if (resolution === 'answered') {
    const byId = new Map((answer?.answers ?? []).map((a) => [a.questionId, a]))
    return (
      <div className="ask-question-card ask-question-card--resolved">
        <div className="ask-question-card__header">{t('answered')}</div>
        <ul className="ask-question-card__resolved-list">
          {questions.map((q) => (
            <li key={q.id}>
              <span className="ask-question-card__resolved-question">{q.question}</span>
              {' — '}
              <span className="ask-question-card__resolved-answer">{summarizeAnswer(byId.get(q.id))}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const question = questions[index]
  const draft = drafts[question.id]
  const options = orderedOptions(question)
  const allowFreeText = question.allowFreeText !== false
  const previewOption = options.find((o) => o.label === hoveredLabel && o.preview)

  const answers = questions.map((q) => draftToAnswer(q.id, drafts[q.id]))
  const allAnswered = answers.every((a) => a !== null)

  function updateDraft(questionId: string, patch: Partial<QuestionDraft>): void {
    kept.set({ ...drafts, [questionId]: { ...drafts[questionId], ...patch } })
  }

  function selectOption(label: string): void {
    if (question.allowMultiple) {
      const already = draft.selectedLabels.includes(label)
      updateDraft(question.id, {
        selectedLabels: already ? draft.selectedLabels.filter((l) => l !== label) : [...draft.selectedLabels, label],
        freeText: '',
      })
    } else {
      updateDraft(question.id, { selectedLabels: [label], freeText: '' })
    }
  }

  function handleFreeTextChange(value: string): void {
    updateDraft(question.id, { freeText: value, selectedLabels: [], showEdit: false, editText: '' })
  }

  function handleSubmit(): void {
    if (!allAnswered) return
    onSubmit({ answers: answers as AskAnswer[] })
  }

  return (
    <div className="ask-question-card" data-testid="ask-question-card">
      <div className="ask-question-card__body">
        <div className="ask-question-card__question-head">
          {question.header && <span className="ask-question-card__chip">{question.header}</span>}
          {questions.length > 1 && (
            <span className="ask-question-card__progress">
              {t('progress', { n: index + 1, total: questions.length })}
            </span>
          )}
        </div>
        <div className="ask-question-card__question-text">{question.question}</div>

        {options.length > 0 && (
          <div className="ask-question-card__options">
            {options.map((option) => (
              <label
                key={option.label}
                className="ask-question-card__option"
                onMouseEnter={() => setHoveredLabel(option.label)}
                onMouseLeave={() => setHoveredLabel((prev) => (prev === option.label ? null : prev))}
                onFocus={() => setHoveredLabel(option.label)}
                onBlur={() => setHoveredLabel((prev) => (prev === option.label ? null : prev))}
              >
                <input
                  type={question.allowMultiple ? 'checkbox' : 'radio'}
                  name={`ask-question-${question.id}`}
                  checked={draft.selectedLabels.includes(option.label)}
                  onChange={() => selectOption(option.label)}
                />
                <span className="ask-question-card__option-label">
                  {option.label}
                  {option.recommended && <span className="ask-question-card__recommended"> {t('recommended')}</span>}
                </span>
                {option.description && <span className="ask-question-card__option-description">{option.description}</span>}
              </label>
            ))}
          </div>
        )}

        {previewOption?.preview && <div className="ask-question-card__preview">{previewOption.preview}</div>}

        {draft.selectedLabels.length > 0 && (
          <div className="ask-question-card__edit">
            {!draft.showEdit ? (
              <button type="button" className="ask-question-card__add-note" onClick={() => updateDraft(question.id, { showEdit: true })}>
                {t('addNote')}
              </button>
            ) : (
              <input
                type="text"
                aria-label={t('noteLabel')}
                className="ask-question-card__edit-input"
                placeholder={t('notePlaceholder')}
                value={draft.editText}
                onChange={(e) => updateDraft(question.id, { editText: e.target.value })}
              />
            )}
          </div>
        )}

        {allowFreeText && (
          <input
            type="text"
            aria-label={t('ownAnswer', { question: question.question })}
            className="ask-question-card__free-text"
            placeholder={t('other')}
            value={draft.freeText}
            onChange={(e) => handleFreeTextChange(e.target.value)}
          />
        )}
      </div>

      <div className="ask-question-card__nav">
        {questions.length > 1 && (
          <>
            <button type="button" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0}>
              {t('back')}
            </button>
            <button type="button" onClick={() => setIndex((i) => Math.min(questions.length - 1, i + 1))} disabled={index === questions.length - 1}>
              {t('next')}
            </button>
          </>
        )}
        <button type="button" className="ask-question-card__submit" onClick={handleSubmit} disabled={!allAnswered || busy}>
          {t('submit')}
        </button>
      </div>
    </div>
  )
}
