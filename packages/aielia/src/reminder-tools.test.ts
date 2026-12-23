import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore, reminderToolsWithClock } from '@buildaharness/runtime'
import { executeReminderTool } from './reminder-tools.js'

function makeStore(namespace: string) {
  return new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace }))
}

describe('executeReminderTool', () => {
  it('creates a reminder normally, and no word list refuses text that reads like a fact (removed 2026-12-09)', async () => {
    const store = makeStore('genuine-reminder')
    expect(await executeReminderTool(store, 'create_reminder', { text: 'Call the dentist' })).toMatch(/Reminder created/)
    expect(await executeReminderTool(store, 'create_reminder', { text: "I'm allergic to shellfish." })).toMatch(/Reminder created/)
    expect(await store.list()).toHaveLength(2)
  })

  it('lists the reminders', async () => {
    const store = makeStore('list-reminders')
    expect(await executeReminderTool(store, 'list_reminders', {})).toBe('No reminders yet.')
    await executeReminderTool(store, 'create_reminder', { text: 'Call the dentist' })
    expect(await executeReminderTool(store, 'list_reminders', {})).toBe('- Call the dentist')
  })
})

describe('reminders with a time', () => {
  const now = new Date(2026, 2, 4, 10, 0)

  it('keeps the time the model gives, refuses a past one, and ignores it without a clock', async () => {
    const store = makeStore('timed')
    expect(await executeReminderTool(store, 'create_reminder', { text: 'dentist', due: '2026-03-06T09:00' }, () => now)).toContain('due 2026-03-06T09:00')
    await expect(executeReminderTool(store, 'create_reminder', { text: 'late', due: '2026-03-01T09:00' }, () => now)).rejects.toThrow('passed')
    await executeReminderTool(store, 'create_reminder', { text: 'no clock', due: '2026-03-06T09:00' })
    expect((await store.list()).map((r) => r.dueAt === null)).toEqual([false, true])
  })

  it('tells the model the time now', () => {
    expect(reminderToolsWithClock(now)[0].description).toContain('Wednesday, 2026-03-04T10:00')
  })
})
