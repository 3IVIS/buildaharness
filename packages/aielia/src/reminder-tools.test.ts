import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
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
