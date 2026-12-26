import { presentTurnResult, type AssistantTurnResult } from '@buildaharness/aielia'

export const NO_REPLY = 'The model sent an empty reply. Try again, or choose another model.'

/** The words a chat column shows for a finished assistant turn, on a screen with no approve button. */
export function answerText(result: AssistantTurnResult): string {
  if (result.status === 'cancelled') throw new Error('Stopped.')
  const shown = presentTurnResult(result)
  if (shown.kind === 'clarification') return shown.questions.map((q) => q.question).join('\n')
  return 'text' in shown ? shown.text.trim() || NO_REPLY : 'reason' in shown ? String(shown.reason) : 'Aielia had no reply.'
}
