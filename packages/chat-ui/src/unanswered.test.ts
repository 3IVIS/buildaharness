import { describe, it, expect } from 'vitest'
import { noteRunning, unanswered } from './unanswered'

const said = (...turns: [string, string][]) => turns.map(([role, content]) => ({ role, content }))
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('unanswered messages', () => {
  it('says running while a turn holds the chat, and nothing once it has ended', async () => {
    const ended = noteRunning('a', 'hello', async () => [])
    await settle()
    expect(await unanswered('a', [])).toBe('running')
    ended()
    await settle()
    expect(await unanswered('a', [])).toEqual({ cut: undefined, queued: [] })
  })

  it('tells an answered repeat from a cut-off one', async () => {
    // Stand in for a closed page: the note is written, and no lock is held for this chat.
    const before = said(['user', 'continue'], ['assistant', 'part one'])
    noteRunning('b', 'continue', async () => before)
    await settle()
    localStorage.setItem('aielia.draft:chat:running:c', localStorage.getItem('aielia.draft:chat:running:b')!)
    expect(await unanswered('c', before)).toMatchObject({ cut: 'continue' })
    expect(await unanswered('c', [...before, ...said(['user', 'continue'], ['assistant', 'part two'])])).toMatchObject({ cut: undefined })
  })
})
