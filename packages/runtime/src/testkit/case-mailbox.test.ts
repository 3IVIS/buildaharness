import { describe, expect, it } from 'vitest'
import { checkCase, mailboxOfCase, parseCase, runCase } from './case'

const base = {
  case_version: '0.1',
  name: 'mailbox',
  mailbox: { folders: ['Inbox', 'Private'], messages: [{ id: 'a', from: 'x@y.test', subject: 'hi', body: 'hello' }, { id: 'b', from: 'z@y.test', subject: 'p', body: 'SECRET', folder: 'Private' }] },
  config: { mayReadMail: true },
  steps: [{ run: 'read' }],
  expect: {},
}

describe('a case with a mailbox', () => {
  it('gives the target an in-memory mailbox and the case settings', async () => {
    const c = parseCase({ ...base, expect: { outcomes: [{ a: 'seen' }] } })
    const run = await runCase(c, async (env) => ({
      async run() {
        expect(env.config).toEqual({ mayReadMail: true })
        const threads = await env.mailbox!.listThreads('inbox')
        return Object.fromEntries(threads.items.map((t) => [t.messageIds[0]!, 'seen']))
      },
    }))
    expect(checkCase(c.expect, run)).toEqual([])
  })

  it('folders are named, the first is the inbox, and ids are the names in lower case', async () => {
    const box = mailboxOfCase(parseCase(base).mailbox!)
    expect((await box.listFolders()).map((f) => [f.id, f.kind])).toEqual([['inbox', 'inbox'], ['private', 'custom']])
    expect((await box.listThreads('private')).items.map((t) => t.messageIds)).toEqual([['b']])
  })

  it('notInCalls fails when a model request holds a text it must not', () => {
    const observed = { calls: [{ system: 's', user: 'a SECRET b' }], records: {}, outcomes: [], files: {} }
    expect(checkCase({ notInCalls: ['SECRET'] }, observed)).toEqual([expect.stringContaining('calls[0]')])
    expect(checkCase({ notInCalls: ['OTHER'] }, observed)).toEqual([])
  })

  it('refuses an unknown key of the mailbox', () => {
    expect(() => parseCase({ ...base, mailbox: { ...base.mailbox, extra: 1 } })).toThrow(/case:/)
  })
})
