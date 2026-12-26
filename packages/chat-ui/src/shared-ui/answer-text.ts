import { presentTurnResult, type AssistantTurnResult } from '@buildaharness/aielia'

const EMPTY_REPLY = 'The model sent an empty reply. Send your message again, or choose another model.'

/** The words a chat column shows for a finished assistant turn, on a screen with no approve button. */
export function answerText(result: AssistantTurnResult): string {
  if (result.status === 'cancelled') throw new Error('Stopped.')
  const shown = presentTurnResult(result)
  if (shown.kind === 'clarification') return shown.questions.map((q) => q.question).join('\n')
  if ('text' in shown) return shown.text.trim() ? shown.text : EMPTY_REPLY
  return 'reason' in shown ? String(shown.reason) : 'Aielia had no reply.'
}
