import { describe, expect, it } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { AssistantTurnResult } from '@buildaharness/aielia'
import { answerText, NO_REPLY } from '../shared-ui/answer-text'
import { resetChatSessions, useChatColumn, type ChatReply } from '../shared-ui/useChatColumn'

const column = (send: () => Promise<ChatReply>) => {
  resetChatSessions()
  window.localStorage.clear()
  return renderHook(() => useChatColumn({ name: 'failures', send, model: '', suggestions: [], onModel: () => undefined }))
}

async function say(result: { current: ReturnType<typeof useChatColumn> }, text: string): Promise<void> {
  act(() => result.current.onInput(text))
  await act(async () => result.current.onSend())
  await waitFor(() => expect(result.current.busy).toBe(false))
}

describe('a chat message that came to nothing', () => {
  it('goes back into the box when the job failed', async () => {
    const { result } = column(() => Promise.reject(new Error('Nothing answered.')))
    await say(result, 'move the office')
    expect(result.current.input).toBe('move the office')
    expect(result.current.lines.at(-1)?.text).toBe('Nothing answered.')
  })

  it('goes back into the box when the reply says nothing was done', async () => {
    const { result } = column(async () => ({ text: 'Nothing was changed.', again: true }))
    await say(result, 'move the office')
    expect(result.current.input).toBe('move the office')
  })

  it('stays sent when it was answered', async () => {
    const { result } = column(async () => ({ text: 'Done.' }))
    await say(result, 'move the office')
    expect(result.current.input).toBe('')
  })

  it('never shows an empty reply', () => {
    expect(answerText({ status: 'ok', reply: '  ' } as AssistantTurnResult)).toBe(NO_REPLY)
  })
})
