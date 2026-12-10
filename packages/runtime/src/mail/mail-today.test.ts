// The mail judges that weigh deadlines are told today's date, from the injected clock.
import { describe, expect, it } from 'vitest'
import { InMemoryTriageStore, TRIAGE_SYSTEM_PROMPT, triageThreads, type TriageThread } from './mail-triage'
import { mailJudgeParts } from './mail-judge'
import type { MailSource } from './mail-source'
import type { Message, Thread } from './model'
import { MailWorkbench } from './mail-workbench'

const NOW = '2026-11-18T23:30:00.000Z'
const LINE = /^Today is Wednesday 2026-11-18 \(UTC\)\./

const message: Message = {
  id: 'm1', accountId: 'a', threadId: 't1', providerId: 'm1', folderIds: ['inbox'], from: { address: 'x@example.com' }, to: [], cc: [],
  subject: 'Report', date: '2026-11-10T09:00:00.000Z', headers: {}, textBody: 'Please send it by Friday.', attachments: [],
  flags: { read: false, starred: false, draft: false, sent: false },
} as Message
const item: TriageThread = { thread: { id: 't1', accountId: 'a', subject: 'Report', messageIds: ['m1'], folderIds: ['inbox'], lastMessageAt: message.date } as Thread, messages: [message] }

describe('today in the mail judges', () => {
  it('triage tells the model today\'s date from the injected clock, ahead of the mail, in every batch', async () => {
    const calls: Array<{ system: string; user: string }> = []
    const other = { thread: { ...item.thread, id: 't2' }, messages: [{ ...message, id: 'm2', threadId: 't2' }] }
    await triageThreads([item, other], {
      account: { aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }, store: new InMemoryTriageStore(), now: () => NOW, batchSize: 1,
      model: async (system, user) => { calls.push({ system, user }); return '{"triage":[]}' },
    })
    expect(calls).toHaveLength(2)
    for (const c of calls) {
      expect(c.system).toBe(TRIAGE_SYSTEM_PROMPT)
      expect(c.user).toMatch(LINE)
      expect(c.user.indexOf('Today is')).toBeLessThan(c.user.indexOf('<untrusted_external_content>'))
    }
  })

  it('a design\'s mail judgement that weighs dates gets the same line through mailJudgeParts', () => {
    const parts = mailJudgeParts({ mail: {} as MailSource }, { today: true, now: () => NOW })
    const user = parts.userMessage!(['one', 'two'])
    expect(user).toMatch(LINE)
    expect(user.endsWith('\n\none\n\n=====\n\ntwo')).toBe(true)
    expect(mailJudgeParts({ mail: {} as MailSource }).userMessage).toBeUndefined()
  })

  it('a question about the mailbox is answered knowing today\'s date', async () => {
    const systems: string[] = []
    const wb = new MailWorkbench({
      provider: { account: { id: 'a' } } as never, cache: {} as never, now: () => NOW,
      model: async (system) => { systems.push(system); return '{"answer":"none"}' },
      ports: { readTools: { definitions: [] } } as never,
    })
    await wb.ask('what is overdue?')
    expect(systems[0]!.split('\n').pop()).toMatch(LINE)
  })
})
