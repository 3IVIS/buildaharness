import { messages } from '@buildaharness/runtime/i18n'

/** The words around a question the assistant asks. The question and its options come from the model. */
export const english = {
  noAnswer: '(no answer)',
  withNote: '{choices} (note: {note})',
  answered: 'Answered',
  progress: 'Question {n} of {total}',
  recommended: '(Recommended)',
  addNote: 'Add a note',
  noteLabel: 'Note about your selection',
  notePlaceholder: 'Add a note about your selection…',
  ownAnswer: 'Your own answer: {question}',
  other: 'Other — type your own answer…',
  back: 'Back',
  next: 'Next',
  submit: 'Submit',
}

export const t = messages('chat.ask-question', english)
