import { describe, it, expect } from 'vitest'
import { keepQueued, noteRunning, removeUnanswered, unanswered } from './unanswered'

const said = (...turns: [string, string][]) => turns.map(([role, content]) => ({ role, content }))
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('unanswered messages', () => {
  it('says running while a turn holds the chat, and nothing once it has ended', async () => {
    const ended = noteRunning('a', 'hello', async () => [])
    await settle()
    expect(await unanswered('a', [])).toBe('running')
    ended(true)
    await settle()
    expect(await unanswered('a', [])).toEqual([])
  })

  it('tells an answered repeat from a cut-off one', async () => {
    // Stand in for a closed page: the note is written, and no lock is held for this chat.
    const before = said(['user', 'continue'], ['assistant', 'part one'])
    noteRunning('b', 'continue', async () => before)
    await settle()
    localStorage.setItem('aielia.draft:chat:running:c', localStorage.getItem('aielia.draft:chat:running:b')!)
    expect(await unanswered('c', before)).toEqual(['continue'])
    expect(await unanswered('c', [...before, ...said(['user', 'continue'], ['assistant', 'part two'])])).toEqual([])
  })

  const failed = async (chat: string, message: string, transcript = said()) => {
    noteRunning(chat, message, async () => transcript)(false)
    await settle()
  }

  it('keeps every message that was not answered, until it is answered or taken back', async () => {
    await failed('d', 'first')
    await failed('d', 'second')
    keepQueued('d', ['third'])
    expect(await unanswered('d', [])).toEqual(['first', 'second', 'third'])
    // Sent again and answered: gone, and no second copy of it was noted meanwhile.
    const ended = noteRunning('d', 'first', async () => [])
    await settle()
    ended(true)
    await settle()
    removeUnanswered('d', 'third')
    expect(await unanswered('d', [])).toEqual(['second'])
  })

  it('does not call a message unanswered when its exchange was kept although the turn failed', async () => {
    let transcript = said()
    const ended = noteRunning('e', 'hello', async () => transcript)
    await settle()
    transcript = said(['user', 'hello'], ['assistant', 'partly'])
    ended(false)
    await settle()
    expect(await unanswered('e', transcript)).toEqual([])
  })
})
