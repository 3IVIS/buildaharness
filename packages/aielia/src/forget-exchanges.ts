import type { ChatMessage } from '@buildaharness/runtime'

/** A message the writer's screen shows was answered in the conversation, oldest first; `gone` marks the ones to forget. */
export interface AskedMessage { text: string; gone: boolean }

/**
 * The conversation without the exchanges marked gone. The screen's messages are matched to the kept ones from the newest back, so the same
 * words said twice ("shorter") are each taken for their own exchange. A message with no match is kept; a reply goes with the messages it
 * answered, when all of them go.
 */
export function withoutExchanges(transcript: readonly ChatMessage[], asked: readonly AskedMessage[]): ChatMessage[] {
  const gone = new Set<number>()
  let before = asked.length
  for (let i = transcript.length - 1; i >= 0; i--) {
    const m = transcript[i]!
    if (m.role !== 'user') continue
    let at = before - 1
    while (at >= 0 && asked[at]!.text !== m.content) at--
    if (at < 0) continue
    before = at
    if (asked[at]!.gone) gone.add(i)
  }
  let users: number[] = []
  let answered = false
  transcript.forEach((m, i) => {
    if (m.role === 'user') {
      if (answered) { users = []; answered = false }
      users.push(i)
    } else if (m.role === 'assistant') {
      answered = true
      if (users.length > 0 && users.every((u) => gone.has(u))) gone.add(i)
    }
  })
  return transcript.filter((_, i) => !gone.has(i))
}
