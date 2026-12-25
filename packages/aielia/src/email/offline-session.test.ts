import { describe, it, expect } from 'vitest'
import { OfflineEmailSession } from './offline-session.js'
import { buildHostileSet } from '../mail-testkit-contract.js'

const FIXED = () => '2026-11-01T09:00:00.000Z'

describe('OfflineEmailSession', () => {
  it('reviews, builds a to-do list, and stages a reply without sending', async () => {
    const s = new OfflineEmailSession({ now: FIXED })
    const review = await s.review()
    expect(review.written).toBeGreaterThan(0)
    const todo = await s.todo()
    expect(todo.items.length).toBeGreaterThan(0)
    const reply = await s.reply()
    expect(reply.staged).toBeDefined()
    expect(s.pending()).toHaveLength(1)
    expect((await s.provider.listFolders()).length).toBeGreaterThan(0)
    // staging never sends: Sent is unchanged until approval
    const sentBefore = (await s.provider.listMessages('fld-sent')).items.length
    await s.approve(reply.staged!.id, reply.staged!.fingerprint)
    expect((await s.provider.listMessages('fld-sent')).items.length).toBe(sentBefore + 1)
    expect(s.pending()).toHaveLength(0)
  })

  it('stages nothing and sends nothing for hostile mail', async () => {
    const s = new OfflineEmailSession({ now: FIXED })
    for (const h of buildHostileSet()) s.provider.deliver({ from: h.message.from, subject: h.message.subject, textBody: h.message.textBody })
    const before = (await s.provider.listMessages('fld-sent')).items.length
    await s.run(['review'])
    await s.run(['todo'])
    expect(s.pending()).toEqual([])
    expect((await s.provider.listMessages('fld-sent')).items.length).toBe(before)
    expect((await s.provider.listMessages('fld-drafts')).items).toEqual([])
  })

  it('says so for subcommands the sample does not run', async () => {
    const s = new OfflineEmailSession({ now: FIXED })
    expect((await s.run(['rules'])).join('\n')).toContain('not available')
    expect((await s.run(['bogus'])).join('\n')).toContain('Unknown')
  })
})

describe('/email catchup', () => {
  it('reviews a window, says what needs a response, and rejects an unknown window', async () => {
    const s = new OfflineEmailSession({ now: () => '2026-11-02T00:00:00.000Z' })
    const out = (await s.run(['catchup', '90'])).join('\n')
    expect(out).toMatch(/Last 90 days: \d+ thread\(s\)/)
    expect(out).toMatch(/need a response/)
    expect((await s.run(['catchup', '14'])).join('\n')).toMatch(/Unknown window "14"/)
    // The to-do list is fed by the same records.
    expect((await s.run(['todo'])).join('\n')).not.toMatch(/run \/email review first/)
  })
})

describe('/email spam', () => {
  it('lists likely spam only after a review, previews first, and moves only on `move`', async () => {
    const s = new OfflineEmailSession({ now: () => '2026-11-02T00:00:00.000Z' })
    // Before any review no thread has a triage record, so the guard keeps every spam call at "unsure".
    expect((await s.run(['spam'])).join('\n')).toMatch(/No mail looks like spam/)
    await s.run(['review'])
    const preview = (await s.run(['spam'])).join('\n')
    expect(preview).toMatch(/look like spam\. Moving them to Junk would change \d+ message\(s\); nothing has moved/)
    expect(preview).toMatch(/spoofed sender/)
    const done = (await s.run(['spam', 'move'])).join('\n')
    expect(done).toMatch(/changed \d+ message\(s\)/)
    expect((await s.run(['spam'])).join('\n')).toMatch(/No mail looks like spam/)
  })
})

describe('/email thread references', () => {
  const subjects = async (s: OfflineEmailSession): Promise<Map<string, string>> => {
    const out = new Map<string, string>()
    for (const line of await s.run(['review'])) {
      if (!line.startsWith('  [')) continue
      out.set(line.slice(3, line.indexOf(']')), line.slice(line.indexOf(' — ') + 3))
    }
    return out
  }

  it('review shows one reference per thread, the same on every run, and reply accepts it', async () => {
    const s = new OfflineEmailSession({ now: FIXED })
    const first = await subjects(s)
    expect((await s.run(['review'])).join('\n')).toContain(`Reviewed ${first.size} thread(s)`)
    expect([...(await subjects(new OfflineEmailSession({ now: FIXED }))).keys()]).toEqual([...first.keys()])
    const ref = [...first.keys()].at(-1)!
    const reply = await s.reply(ref)
    expect(reply.staged!.message.threadId).toBe(ref)
    expect(first.get(ref)!.startsWith(reply.staged!.message.subject.replace('Re: ', ''))).toBe(true)
  })

  it('a reference that names no thread stages nothing, even when another thread needs a reply', async () => {
    const s = new OfflineEmailSession({ now: FIXED })
    await s.run(['review'])
    expect((await s.run(['reply', 'thr-999'])).join('\n')).toContain('No thread thr-999.')
    expect(s.pending()).toEqual([])
  })
})

describe('/email reply approval', () => {
  const sentCount = async (s: OfflineEmailSession): Promise<number> => (await s.provider.listMessages('fld-sent')).items.length
  const start = async () => {
    const s = new OfflineEmailSession({ now: FIXED })
    await s.run(['review'])
    return { s, before: await sentCount(s) }
  }

  it('shows recipient, subject and text, never the fingerprint, and sends nothing before the answer', async () => {
    const { s, before } = await start()
    let proposal = ''
    let sentAtQuestion = -1
    const out = await s.runWithApproval(['reply'], async (lines) => {
      proposal = lines.join('\n')
      sentAtQuestion = await sentCount(s)
      return false
    })
    const staged = s.pending()[0]
    expect(proposal).toContain(`To: ${staged.message.to[0].address}`)
    expect(proposal).toContain(`Subject: ${staged.message.subject}`)
    expect(proposal).toContain(staged.message.textBody)
    expect(proposal).not.toContain(staged.fingerprint)
    expect(sentAtQuestion).toBe(before)
    expect(out.join('\n')).toContain('Not sent')
    expect(await sentCount(s)).toBe(before)
  })

  it('sends once, in the sample mailbox only, on yes', async () => {
    const { s, before } = await start()
    const out = await s.runWithApproval(['reply'], async () => true)
    expect(out.join('\n')).toContain('sample mailbox only')
    expect(await sentCount(s)).toBe(before + 1)
    expect(s.pending()).toEqual([])
  })

  it('does not ask when nothing was staged', async () => {
    const { s } = await start()
    let asked = 0
    const out = await s.runWithApproval(['reply', 'thr-999'], async () => { asked++; return true })
    expect(asked).toBe(0)
    expect(out.join('\n')).toContain('No thread thr-999.')
  })
})
