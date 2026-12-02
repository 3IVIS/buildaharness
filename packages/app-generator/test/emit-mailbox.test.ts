// @vitest-environment node
// The design's `mailbox` port: generated src/mailboxes.ts, the validator's refusals, and the exporter refusing such a design.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createMemoryMailbox } from '@buildaharness/runtime/mail'
import { GeneratorError, generateProject } from '../src/index.js'
import { mailboxesFile } from '../src/emit-mailbox.js'
import { documentCases, documentDesign, type Design } from './designs.js'

const mailDesign = (): Design => {
  const d = documentDesign()
  d.settings.mayReadMail = { type: 'boolean', default: false, help: 'Let a model read this mailbox.' }
  d.ports.inbox = { kind: 'mailbox', route: 'imap', read_setting: 'mayReadMail', exclude_senders: ['@blocked.example'], exclude_folders: ['Private'], window_days: 30, maxThreads: 20 }
  return d
}

describe('mailbox port', () => {
  it('a design with a mailbox gets src/mailboxes.ts, one without does not', () => {
    expect(generateProject(documentDesign(), { cases: documentCases() }).some((f) => f.path === 'src/mailboxes.ts')).toBe(false)
    const file = generateProject(mailDesign(), { cases: documentCases() }).find((f) => f.path === 'src/mailboxes.ts')!
    expect(file.content).toContain("route: 'imap'")
    expect(file.content).toContain("excludeSenders: ['@blocked.example']")
    expect(file.content).toContain("from '@buildaharness/runtime/mail'")
  })

  it('refuses a read setting that is missing, not boolean or on by default', () => {
    for (const [mutate, text] of [
      [(d: Design) => { d.ports.inbox.read_setting = 'nope' }, 'is not a setting'],
      [(d: Design) => { d.settings.mayReadMail = { type: 'string' } }, 'must be a boolean'],
      [(d: Design) => { d.settings.mayReadMail.default = true }, 'must not default to on'],
      [(d: Design) => { d.ports.inbox.exclude_senders = ['a b'] }, 'address or @domain'],
    ] as const) {
      const d = mailDesign()
      mutate(d)
      expect(() => generateProject(d, { cases: documentCases() })).toThrow(GeneratorError)
      try { generateProject(d, { cases: documentCases() }) } catch (e) { expect(String((e as GeneratorError).issues?.map((i) => i.message) ?? e)).toContain(text) }
    }
  })

  it('the generated code lists nothing while the setting is off, and applies the exclusions when on', async () => {
    const dir = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.tmp-mailbox-'))
    try {
      const path = join(dir, 'mailboxes.ts')
      writeFileSync(path, mailboxesFile(mailDesign(), '// header'))
      const { openMailbox } = (await import(path)) as typeof import('../src/emit-mailbox.js') & { openMailbox: (h: any, n: string, may: boolean, now?: () => number) => any }
      const now = Date.parse('2026-02-01T00:00:00Z')
      const m = (id: string, from: string, date: string) => ({
        id, accountId: 'a', threadId: `t-${id}`, providerId: id, folderIds: ['inbox'], from: { address: from }, to: [], cc: [], subject: id, date, headers: {},
        textBody: id, attachments: [], flags: { read: false, starred: false, draft: false },
      })
      const box = createMemoryMailbox({
        account: { id: 'a', provider: 'fake', address: 'me@x.com', displayName: 'me', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] },
        folders: [{ id: 'inbox', accountId: 'a', providerId: 'inbox', name: 'Inbox', kind: 'inbox' } as any],
        messages: [m('ok', 'a@x.com', '2026-01-25T00:00:00Z'), m('blocked', 'b@blocked.example', '2026-01-26T00:00:00Z'), m('old', 'c@x.com', '2025-06-01T00:00:00Z')],
      })
      const host = { provider: () => box }
      expect((await openMailbox(host, 'inbox', false, () => now).list()).items).toEqual([])
      expect((await openMailbox(host, 'inbox', true, () => now).list()).items.map((t: any) => t.id)).toEqual(['t-ok'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
