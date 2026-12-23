import { describe, it, expect } from 'vitest'
import { commandForKey, filterCommands, opensPalette } from './key-commands'

const commands = [{ id: 'reply', label: 'Reply', key: 'r' }, { id: 'all', label: 'Reply to all', key: 'a' }, { id: 'todo', label: 'Show To do' }]

describe('key commands', () => {
  it('finds the command of a single key, not of a modified one or one typed into a field', () => {
    expect(commandForKey(commands, { key: 'r' })?.id).toBe('reply')
    expect(commandForKey(commands, { key: 'r', ctrlKey: true })).toBeUndefined()
    expect(commandForKey(commands, { key: 'r', typing: true })).toBeUndefined()
    expect(commandForKey(commands, { key: 'x' })).toBeUndefined()
  })
  it('Ctrl+K and Cmd+K open the palette', () => {
    expect(opensPalette({ key: 'k', ctrlKey: true, typing: true })).toBe(true)
    expect(opensPalette({ key: 'K', metaKey: true })).toBe(true)
    expect(opensPalette({ key: 'k' })).toBe(false)
  })
  it('filters by every typed word', () => {
    expect(filterCommands(commands, 'rep all').map((c) => c.id)).toEqual(['all'])
    expect(filterCommands(commands, '')).toHaveLength(3)
  })
})
