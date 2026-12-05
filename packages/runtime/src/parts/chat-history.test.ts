import { describe, expect, it } from 'vitest'
import { chatHistoryMessages } from './chat-history'

describe('chat history', () => {
  it('alternates sides, joins runs, starts with the writer and ends with the assistant', () => {
    const out = chatHistoryMessages([
      { from: 'aielia', text: 'hi' }, { from: 'you', text: 'one' }, { from: 'you', text: 'two' }, { from: 'aielia', text: 'ok' }, { from: 'you', text: 'the instruction' },
    ])
    expect(out).toEqual([{ role: 'user', content: 'one\n\ntwo' }, { role: 'assistant', content: 'ok' }])
  })
  it('clips long turns and handles none', () => {
    expect(chatHistoryMessages(undefined)).toEqual([])
    const out = chatHistoryMessages([{ from: 'you', text: 'x'.repeat(5000) }, { from: 'aielia', text: 'y' }])
    expect(out[0].content.length).toBe(2000)
  })
})
