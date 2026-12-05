import { describe, it, expect } from 'vitest'
import { chooseDataSource, createSampleMode } from './sample-mode'

describe('sample mode', () => {
  const sample = createSampleMode({ backend: 'sample', message: 'Only a sample' })
  it('refuses every model call with the message', async () => {
    const llm = sample.llm()
    await expect(llm.callChatSync([], {} as never)).rejects.toThrow('Only a sample')
    await expect(llm.callChatStructured([], {} as never)).rejects.toThrow('Only a sample')
    await expect((async () => { for await (const _ of llm.callChat([], {} as never)) void _ })()).rejects.toThrow('Only a sample')
  })
  it('answers chat at once and knows its backend', () => {
    expect(sample.answer()).toEqual({ reply: 'Only a sample.', model: 'sample' })
    expect(sample.isSample('sample')).toBe(true)
    expect(sample.isSample('openai')).toBe(false)
  })
  it('chooses the data source', () => {
    expect(chooseDataSource({ sample: true, liveAvailable: true })).toBe('sample')
    expect(chooseDataSource({ liveAvailable: true })).toBe('live')
    expect(chooseDataSource({ liveAvailable: false })).toBe('unavailable')
    expect(chooseDataSource({ liveAvailable: false, fallbackToSample: true })).toBe('sample')
  })
})
