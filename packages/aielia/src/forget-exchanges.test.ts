import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import type { ChatMessage } from '@buildaharness/runtime'
import { withoutExchanges } from './forget-exchanges.js'

const talk = (...parts: string[]): ChatMessage[] => parts.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content }) as ChatMessage)
const said = (m: ChatMessage[]): string[] => m.map((x) => x.content as string)

describe('withoutExchanges', () => {
  it('takes out a middle exchange with its reply', () => {
    const out = withoutExchanges(talk('a', 'A', 'b', 'B', 'c', 'C'), [{ text: 'a', gone: false }, { text: 'b', gone: true }, { text: 'c', gone: false }])
    expect(said(out)).toEqual(['a', 'A', 'c', 'C'])
  })
  it('matches the same words said twice to their own exchanges', () => {
    const out = withoutExchanges(talk('shorter', '1', 'shorter', '2'), [{ text: 'shorter', gone: true }, { text: 'shorter', gone: false }])
    expect(said(out)).toEqual(['shorter', '2'])
  })
  it('keeps what has no line, and a reply whose other question stays', () => {
    const transcript: ChatMessage[] = [{ role: 'user', content: 'old' }, { role: 'assistant', content: 'O' }, { role: 'user', content: 'x' }, { role: 'user', content: 'y' }, { role: 'assistant', content: 'XY' }]
    expect(said(withoutExchanges(transcript, [{ text: 'x', gone: true }, { text: 'y', gone: false }]))).toEqual(['old', 'O', 'y', 'XY'])
  })
})

describe('forgetExchanges on the assistant', () => {
  it('takes them out of the transcript and its search, without a model call', async () => {
    const memory = new InMemoryAdapter()
    const calls: number[] = []
    const llm = { callChatStructured: async () => { calls.push(1); return { content: '' } } } as unknown as ILLMClient
    const assistant = await PersonalAssistant.create({ llmClient: llm, memory })
    await memory.set('transcript:write', talk('apples', 'A', 'pears', 'B'))
    await assistant.forgetExchanges('write', [{ text: 'apples', gone: true }, { text: 'pears', gone: false }])
    expect(said(await assistant.getTranscript('write'))).toEqual(['pears', 'B'])
    await assistant.forgetExchanges('write', 'all')
    expect(await assistant.getTranscript('write')).toEqual([])
    expect(calls).toEqual([])
  })
})
