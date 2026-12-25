import { describe, expect, it } from 'vitest'
import { readMailProposal, type ProposalContext } from './mail-chat-proposal'
import type { Folder, Message } from './model'

const folder = (id: string, kind: Folder['kind'], name = id): Folder => ({ id, accountId: 'a', name, kind, unreadCount: 0 }) as Folder
const msg = (id: string, over: Partial<Message> = {}): Message => ({
  id, accountId: 'a', threadId: `t${id}`, folderIds: ['inbox'], from: { address: 'news@x.example' }, to: [], cc: [], bcc: [], date: '2026-11-01T00:00:00Z',
  subject: `S${id}`, textBody: '', headers: {}, attachments: [], flags: { read: false, starred: false, draft: false }, ...over,
}) as Message
const ctx: ProposalContext = {
  abilities: { move: true, trash: false, saveDraft: false, send: false },
  folders: [folder('inbox', 'inbox'), folder('arch', 'archive'), folder('trash', 'trash'), folder('sent', 'sent'), folder('rec', 'custom', 'Receipts')],
  messages: [msg('1'), msg('2', { flags: { read: true, starred: false, draft: false } }), msg('3', { folderIds: ['arch'] }), msg('4', { threadId: 't1', folderIds: ['sent'] })],
  excludedFolders: [],
  now: '2026-11-02T00:00:00Z',
}
const ids = (raw: unknown, c = ctx): string[] | undefined => readMailProposal(raw, c)?.messages.map((m) => m.id)

describe('a change proposed by the chat', () => {
  it('lists only what would change, and a thread id leaves the sent reply alone', () => {
    expect(ids({ action: 'archive', ids: ['1', '2', '3', 'made-up'] })).toEqual(['1', '2'])
    expect(ids({ action: 'mark_read', ids: ['t1', '2'] })).toEqual(['1'])
  })
  it('one message is a proposal like any other', () => {
    expect(ids({ action: 'move', ids: ['1'], folder: 'receipts' })).toEqual(['1'])
  })
  it('drops what this account or mailbox cannot do', () => {
    expect(readMailProposal({ action: 'trash', ids: ['1'] }, ctx)).toBeUndefined()
    expect(readMailProposal({ action: 'move', ids: ['1'], folder: 'trash' }, ctx)).toBeUndefined()
    expect(readMailProposal({ action: 'delete_forever', ids: ['1'] }, ctx)).toBeUndefined()
    expect(readMailProposal({ action: 'snooze', ids: ['1'], until: '2020-01-01' }, ctx)).toBeUndefined()
    expect(readMailProposal({ action: 'archive', ids: ['1'] }, { ...ctx, abilities: { ...ctx.abilities, move: false } })).toBeUndefined()
  })
})
