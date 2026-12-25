import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { conversationTitle, createConversationList, groupConversationsByDay, CONVERSATION_TITLE_MAX } from './conversation-list'

describe('conversation list', () => {
  const clock = () => {
    let at = Date.parse('2026-03-10T10:00:00Z')
    return () => new Date((at += 60_000))
  }
  const make = () => createConversationList(new InMemoryAdapter({ scope: 'thread', namespace: `c-${Math.random()}` }), clock())

  it('lists conversations newest use first, keeps a title once given, renames and removes', async () => {
    const list = make()
    await list.touch('a', 'Plan the trip\nwith detail')
    await list.touch('b', 'Tax letter')
    await list.touch('a', 'a later message')
    expect((await list.list()).map((c) => [c.id, c.title])).toEqual([['a', 'Plan the trip'], ['b', 'Tax letter']])
    await list.rename('b', '  Letter to the   tax office ')
    await list.rename('b', '   ')
    await list.remove('a')
    expect((await list.list()).map((c) => c.title)).toEqual(['Letter to the tax office'])
  })

  it('keeps both of two changes made at once', async () => {
    const list = make()
    await Promise.all([list.touch('a', 'one'), list.touch('b', 'two')])
    expect(await list.list()).toHaveLength(2)
  })

  it('cuts a long title at a word and names an empty one', () => {
    expect(conversationTitle('word '.repeat(40)).length).toBeLessThanOrEqual(CONVERSATION_TITLE_MAX)
    expect(conversationTitle('word '.repeat(40)).endsWith('word…')).toBe(true)
    expect(conversationTitle('\n  \n')).toBe('Untitled chat')
  })

  it('groups by day of last use', () => {
    const item = (id: string, updatedAt: string) => ({ id, title: id, createdAt: updatedAt, updatedAt })
    const now = new Date(2026, 2, 10, 12)
    const groups = groupConversationsByDay([item('a', new Date(2026, 2, 10, 1).toISOString()), item('b', new Date(2026, 2, 9, 23).toISOString()), item('c', new Date(2026, 1, 1).toISOString())], now)
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([['Today', ['a']], ['Yesterday', ['b']], ['Earlier', ['c']]])
  })
})
