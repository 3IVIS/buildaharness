import { describe, expect, it } from 'vitest'
import type { AssistantTurnResult } from '@buildaharness/aielia'
import { answerText } from './answer-text'

describe('answerText', () => {
  it('says an empty reply was empty, instead of showing nothing', () => {
    expect(answerText({ status: 'ok', reply: '  ' } as AssistantTurnResult)).toMatch(/empty reply/)
    expect(answerText({ status: 'ok', reply: 'Hello' } as AssistantTurnResult)).toBe('Hello')
  })
})
