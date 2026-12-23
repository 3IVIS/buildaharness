import { describe, expect, it, vi } from 'vitest'
import { TurnAbortedError } from '../stop'
import { chatModeBox, chatModeOf, routeChatMode, type ChatOutcome } from './chat-mode'

// A neutral example: messages to a garden assistant about a planting bed.
type Wish = { wish: 'replant' | 'ideas' | 'redesign' | 'inspect' | 'chat' }
const outcomeOf = (r: Wish): ChatOutcome => ({ replant: 'apply', ideas: 'propose', redesign: 'draft', inspect: 'review', chat: 'answer' } as const)[r.wish]

describe('chat modes', () => {
  it('in Auto the reading decides', async () => {
    for (const [wish, outcome] of [['replant', 'apply'], ['ideas', 'propose'], ['redesign', 'draft'], ['inspect', 'review'], ['chat', 'answer']] as const) {
      expect(await routeChatMode<Wish>({ mode: 'auto', read: async () => ({ wish }), outcomeOf })).toEqual({ outcome, reading: { wish } })
    }
  })

  it('a forced mode makes no reading call, and Just answer never changes anything', async () => {
    const read = vi.fn(async (): Promise<Wish> => ({ wish: 'replant' }))
    expect(await routeChatMode({ mode: 'answer', read, outcomeOf })).toEqual({ outcome: 'answer' })
    expect(await routeChatMode({ mode: 'suggest', read, outcomeOf })).toEqual({ outcome: 'propose' })
    expect(await routeChatMode({ mode: 'change', read, outcomeOf })).toEqual({ outcome: 'apply' })
    expect(read).not.toHaveBeenCalled()
  })

  it('a failed or unclear reading is an answer', async () => {
    const run = (read: () => Promise<Wish | undefined>) => routeChatMode<Wish>({ mode: 'auto', read, outcomeOf })
    expect(await run(async () => { throw new Error('model down') })).toEqual({ outcome: 'answer' })
    expect(await run(async () => undefined)).toEqual({ outcome: 'answer' })
    expect(await run(async () => ({ wish: 'dig it all up' as Wish['wish'] }))).toEqual({ outcome: 'answer' })
  })

  it('a stop is not turned into an answer', async () => {
    expect(await routeChatMode<Wish>({ mode: 'auto', read: async () => null, outcomeOf })).toBeNull()
    await expect(routeChatMode<Wish>({ mode: 'auto', read: async () => { throw new TurnAbortedError() }, outcomeOf })).rejects.toBeInstanceOf(TurnAbortedError)
  })

  it('gives the mode box the app wording and keeps the app stored values', () => {
    const box = chatModeBox({ auto: 'Decide for me', answer: 'Only talk', change: 'Change the bed' }, { answer: 'Nothing is changed.' }, { change: 'edit' })
    expect(box.options.map((o) => o.value)).toEqual(['auto', 'answer', 'edit'])
    expect(box.hints).toEqual({ answer: 'Nothing is changed.' })
    expect(chatModeOf('edit', { change: 'edit' })).toBe('change')
    expect(chatModeOf('change', { change: 'edit' })).toBeUndefined()
    expect(chatModeOf('nonsense')).toBeUndefined()
  })
})
