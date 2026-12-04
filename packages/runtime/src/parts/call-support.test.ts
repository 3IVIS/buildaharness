import { describe, expect, it } from 'vitest'
import type { ILLMClient } from '../llm-client'
import { raceStop, readReferencePages, rememberErrors, savedText } from './call-support'
import { createMemorySettingsStore } from './settings-store'

const failing = (message: string): ILLMClient => ({
  async *callChat() { throw new Error(message) },
  callChatSync: async () => { throw new Error(message) },
  callChatStructured: async () => { throw new Error(message) },
})

describe('call support', () => {
  it('remembers the last error of every kind of call and still throws it', async () => {
    const seen: string[] = []
    const c = rememberErrors(failing('boom'), (m) => seen.push(m))
    await expect(c.callChatSync([], {})).rejects.toThrow('boom')
    await expect(c.callChatStructured([], [], {})).rejects.toThrow('boom')
    await expect((async () => { for await (const _ of c.callChat([], {})) void _ })()).rejects.toThrow('boom')
    expect(seen).toEqual(['boom', 'boom', 'boom'])
  })
  it('stops waiting when the signal aborts, at once when it already has', async () => {
    const never = new Promise<number>(() => undefined)
    const ac = new AbortController()
    const p = raceStop(never, ac.signal)
    ac.abort()
    expect(await p).toBe('stopped')
    expect(await raceStop(never, ac.signal)).toBe('stopped')
    expect(await raceStop(Promise.resolve(3))).toBe(3)
    expect(await raceStop(Promise.resolve(4), new AbortController().signal)).toBe(4)
  })
  it('reads pages, cutting them and saying why one could not be read', async () => {
    const fetchPage = async (u: string): Promise<string> => { if (u === 'bad') throw new Error('nope'); return u === 'empty' ? '  ' : ' long text ' }
    const r = await readReferencePages(['a', 'empty', 'bad'], { fetchPage, maxChars: 4, noReader: 'no reader', noText: 'no text' })
    expect(r.pages).toEqual([{ url: 'a', text: 'long' }])
    expect(r.failed).toEqual([{ url: 'empty', reason: 'no text' }, { url: 'bad', reason: 'nope' }])
    expect((await readReferencePages(['x'], { maxChars: 4, noReader: 'no reader', noText: 't' })).failed).toEqual([{ url: 'x', reason: 'no reader' }])
  })
  it('reads a saved text with a fallback', async () => {
    const s = createMemorySettingsStore()
    expect(await savedText(s, 'k', 'dflt')).toBe('dflt')
    await s.setSetting('k', '  ')
    expect(await savedText(s, 'k', 'dflt')).toBe('dflt')
    await s.setSetting('k', 'mine')
    expect(await savedText(s, 'k', 'dflt')).toBe('mine')
  })
})
