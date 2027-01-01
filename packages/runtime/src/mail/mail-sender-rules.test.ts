import { describe, expect, it } from 'vitest'
import { InMemoryEmailCache } from './mail-cache'
import { MailWorkbench } from './mail-workbench'
import { RuleStore, exactMatch, learnSubjectRules } from './mail-rules'
import type { EmailProvider } from './provider'
import type { FilingRule, Folder, Message } from './model'

const folder = (id: string, kind: Folder['kind'], name: string): Folder => ({ id, accountId: 'a', providerId: id, kind, name, unreadCount: 0 })
const folders = [folder('inbox', 'inbox', 'Inbox'), folder('rec', 'custom', 'Receipts'), folder('ship', 'custom', 'Shipping')]
let n = 0
const mail = (subject: string, folderId: string, from = 'no-reply@shop.example'): Message => {
  const id = `m${++n}`
  return { id, accountId: 'a', threadId: `t-${id}`, folderIds: [folderId], from: { address: from }, to: [{ address: 'me@example.org' }], cc: [], subject, date: '2026-05-01T10:00:00.000Z', textBody: 'body', headers: {}, attachments: [], flags: { read: false, starred: false, draft: false, answered: false } } as unknown as Message
}
const filed = [
  mail('Your receipt for order 1', 'rec'), mail('Your receipt for order 2', 'rec'), mail('Your receipt for order 3', 'rec'),
  mail('Your parcel has shipped (1)', 'ship'), mail('Your parcel has shipped (2)', 'ship'), mail('Your parcel has shipped (3)', 'ship'),
]
const answer = (rules: object[]) => async () => JSON.stringify({ rules })
const both = [{ sender: 'no-reply@shop.example', folderId: 'rec', phrase: 'Your receipt' }, { sender: 'no-reply@shop.example', folderId: 'ship', phrase: 'has shipped' }]

describe('sender and subject rules', () => {
  it('splits one sender by subject, showing the model subjects only', async () => {
    let shown = ''
    const rules = await learnSubjectRules({ id: 'a' }, folders, filed, async (s, u) => { shown = u; return answer(both)() }, new RuleStore())
    expect(rules.map((r) => [r.match.kind === 'sender_subject' && r.match.phrase, r.action.target])).toEqual([['Your receipt', 'rec'], ['has shipped', 'ship']])
    expect(shown).not.toContain('body')
    expect(exactMatch(rules[0]!.match, mail('YOUR  RECEIPT for order 9', 'inbox'))).toBe(true)
    expect(exactMatch(rules[0]!.match, mail('Your receipt', 'inbox', 'other@shop.example'))).toBe(false)
  })

  it('drops a phrase that does not tell the folders apart, and an invented one', async () => {
    const rules = await learnSubjectRules({ id: 'a' }, folders, filed, answer([
      { sender: 'no-reply@shop.example', folderId: 'rec', phrase: 'Your ' },
      { sender: 'no-reply@shop.example', folderId: 'rec', phrase: 'Invoice' },
      { sender: 'nobody@x.example', folderId: 'rec', phrase: 'Your receipt' },
    ]), new RuleStore())
    expect(rules).toEqual([])
  })

  const inbox = [mail('Your receipt for order 7', 'inbox'), mail('Something else entirely', 'inbox')]
  const workbench = async (stored: FilingRule[], model: (s: string, u: string) => Promise<string>) => {
    const cache = new InMemoryEmailCache()
    const all = [...filed, ...inbox]
    await cache.upsertFolders(folders)
    await cache.upsertMessages(all)
    await cache.upsertThreads(all.map((m) => ({ id: m.threadId, accountId: 'a', subject: m.subject, folderIds: m.folderIds, lastMessageAt: m.date, messageIds: [m.id] }) as never))
    let kept: FilingRule[] = stored
    const wb = new MailWorkbench({
      provider: { account: { id: 'a', address: 'me@example.org', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] } } as unknown as EmailProvider,
      cache, model, now: () => '2026-05-02T00:00:00.000Z', ports: {} as never,
      ruleStorage: { load: () => structuredClone(kept), save: (r) => { kept = r } },
    })
    await wb.refresh()
    return { wb, kept: () => kept }
  }

  it('an approved rule is kept and files unread mail without showing it to the model', async () => {
    const first = await workbench([], answer(both))
    const proposed = await first.wb.ruleProposals()
    expect(proposed.saved).toEqual([])
    const receipt = proposed.proposals.find((p) => p.folder === 'Receipts')!
    expect(first.wb.useRule(receipt.rule.id)).toHaveLength(1)

    const prompts: string[] = []
    const later = await workbench(first.kept(), async (_s, u) => { prompts.push(u); return '{}' })
    const view = await later.wb.filing(30)
    const group = view.groups.find((g) => g.folderId === 'rec')!
    expect(group.rows.map((r) => r.subject)).toEqual(['Your receipt for order 7'])
    expect(group.rows[0]!.reason).toMatch(/^Your rule: /)
    expect(prompts.join('\n')).not.toContain('Your receipt for order 7')
    expect(prompts.join('\n')).toContain('Something else entirely')
    expect(later.wb.removeRule(later.wb.savedRules()[0]!.id)).toEqual([])
    expect(later.kept()).toEqual([])
  })
})
