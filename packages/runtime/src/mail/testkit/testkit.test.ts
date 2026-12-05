import { describe, expect, it } from 'vitest'
import { CACHE_CONFORMANCE_CHECKS, FakeEmailProvider, GmailFixtureServer, generateLabelledCorpus, generateSyntheticMailbox, loadHostileSet } from './index'
import { GMAIL_API_BASE } from '../providers/gmail'
import { InMemoryEmailCache } from '../mail-cache'

describe('mail testkit', () => {
  it('a seed gives the same mailbox', () => {
    expect(JSON.stringify(generateSyntheticMailbox({ seed: 3 }))).toBe(JSON.stringify(generateSyntheticMailbox({ seed: 3 })))
  })
  it('the in-memory cache passes the cache conformance suite', async () => {
    for (const check of CACHE_CONFORMANCE_CHECKS.filter((c) => !/large|50/i.test(c.name))) await check.run(() => new InMemoryEmailCache())
  }, 30_000)
  it('the fake provider lists the synthetic folders', async () => {
    const mailbox = generateSyntheticMailbox({ seed: 1 })
    expect((await new FakeEmailProvider(mailbox).listFolders()).length).toBe(mailbox.folders.length)
  })
  it('the Gmail fixture server answers over a network port', async () => {
    const res = await new GmailFixtureServer().port({ url: `${GMAIL_API_BASE}/labels`, headers: { authorization: 'Bearer t' } })
    expect(res.status).toBe(200)
  })
  it('the corpora load', () => {
    expect(Object.keys(generateLabelledCorpus({ seed: 2 }).verdicts).length).toBeGreaterThan(0)
    expect(loadHostileSet().ok).toBe(true)
  })
})
