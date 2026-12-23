import { describe, expect, it, vi } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { watchDueReminders } from './due-reminders.js'

describe('the terminal\'s due reminders', () => {
  it('prints a due one once and leaves a later one', async () => {
    const store = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'cli-due' }))
    await store.create('pay rent', new Date(Date.now() - 1000).toISOString())
    await store.create('later', new Date(Date.now() + 3_600_000).toISOString())
    const said: string[] = []
    const stop = watchDueReminders(store, (t) => said.push(t))
    await vi.waitFor(() => expect(said).toHaveLength(1))
    stop()
    expect(said[0]).toContain('pay rent')
    expect((await store.list()).map((r) => r.done)).toEqual([true, false])
  })
})
