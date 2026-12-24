import { describe, expect, it, vi } from 'vitest'
import { hasReminderRoutine, makeReminderRoutine } from './reminder-routine'

const saved = new Map<string, unknown>()
vi.mock('./routines/routines-services', () => ({
  webRoutinesServices: () => ({
    store: {
      get: async (id: string) => (saved.has(id) ? { status: 'ok', value: saved.get(id) } : { status: 'missing' }),
      update: async (id: string, change: (current: unknown) => unknown) => { saved.set(id, change(saved.get(id))) },
    },
  }),
}))

describe('a reminder made into a routine on the web', () => {
  it('is saved once, however often it is asked', async () => {
    const reminder = { id: 'r1', rawText: 'stretch', dueAt: '2027-01-01T09:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', done: false }
    expect(await hasReminderRoutine('r1')).toBe(false)
    await makeReminderRoutine({} as never, reminder as never, 'daily')
    await makeReminderRoutine({} as never, reminder as never, 'weekly')
    expect(saved.size).toBe(1)
    expect(await hasReminderRoutine('r1')).toBe(true)
  })
})
