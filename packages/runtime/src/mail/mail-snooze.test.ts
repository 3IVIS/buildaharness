import { describe, it, expect } from 'vitest'
import { createMailboxActions, readMailSnoozes, snoozeChoices } from './mail-change'
import { InMemoryEmailCache } from './mail-cache'
import { syncAccount } from './mail-sync'
import { FakeEmailProvider, generateSyntheticMailbox } from './testkit/index'

describe('snooze choices', () => {
  it('are later today, tomorrow morning and next Monday, all ahead of now', () => {
    for (let day = 1; day <= 7; day++) {
      const now = new Date(2026, 11, 20 + day, 23, 30)
      const [later, tomorrow, monday] = snoozeChoices(now).map((c) => new Date(c.until))
      expect(later!.getTime() - now.getTime()).toBe(3 * 3_600_000)
      expect([tomorrow!.getDate(), tomorrow!.getHours()]).toEqual([new Date(2026, 11, 21 + day).getDate(), 8])
      expect(monday!.getDay()).toBe(1)
      expect(monday!.getTime()).toBeGreaterThan(now.getTime())
    }
  })
  it('kept snoozes of the wrong shape are dropped', () => {
    expect(readMailSnoozes('{}')).toEqual([])
    expect(readMailSnoozes('[{"accountId":"a"}]')).toEqual([])
  })
})

describe('snooze', () => {
  async function setup() {
    let now = '2026-11-02T10:00:00.000Z'
    const provider = new FakeEmailProvider(generateSyntheticMailbox())
    const cache = new InMemoryEmailCache()
    await syncAccount(provider, cache)
    const folders = await cache.getFolders(provider.account.id)
    const folder = (kind: string): string => folders.find((f) => f.kind === kind)!.id
    const actions = createMailboxActions({ parts: [{ provider, cache }], switches: () => ({ move: true, send: false }), now: () => now })
    const message = (await cache.queryMessages({ folderId: folder('inbox') }, { offset: 0, limit: 1 })).items[0]!
    const where = async (id: string): Promise<string[]> => (await provider.getMessage(id)).folderIds
    return { provider, actions, message, folder, where, later: (to: string) => { now = to } }
  }

  it('puts the message away and brings it back, unread, once it is due', async () => {
    const t = await setup()
    await t.provider.markRead([t.message.id], true)
    const r = await t.actions.apply(t.message.accountId, { type: 'snooze', until: '2026-11-03T08:00:00.000Z' }, [t.message.id])
    const [s] = r.snoozed!
    expect(await t.where(s!.messageId)).toContain(t.folder('archive'))
    expect((await t.actions.wake(r.snoozed!)).pending).toHaveLength(1)
    t.later('2026-11-03T08:00:00.000Z')
    const woken = await t.actions.wake(r.snoozed!)
    expect(woken).toMatchObject({ threadIds: [t.message.threadId], pending: [] })
    expect(await t.where(s!.messageId)).toContain(t.folder('inbox'))
    expect((await t.provider.getMessage(s!.messageId)).flags.read).toBe(false)
  })

  it('leaves a message the person has moved since where they put it', async () => {
    const t = await setup()
    const r = await t.actions.apply(t.message.accountId, { type: 'snooze', until: '2026-11-03T08:00:00.000Z' }, [t.message.id])
    await t.actions.apply(t.message.accountId, { type: 'trash' }, [r.snoozed![0]!.messageId])
    t.later('2026-11-04T00:00:00.000Z')
    await t.actions.wake(r.snoozed!)
    expect(await t.where(r.snoozed![0]!.messageId)).not.toContain(t.folder('inbox'))
  })
})
