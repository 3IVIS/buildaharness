import { describe, it, expect } from 'vitest'
import { FakeEmailProvider } from '../mail-testkit-contract.js'
import { generateSyntheticMailbox } from '../mail-testkit-contract.js'
import { EmailProviderError } from '../mail-contract.js'
import { SendCoordinator, EmailSendError, type StagedMessage } from './send.js'

const msg = (subject = 'Hi'): StagedMessage => ({ to: [{ address: 'a@example.org' }], cc: [], bcc: [], subject, textBody: 'Yes.' })

/** A provider whose sends are counted, and which can be told how the next send ends. */
function setup(opts: { delaySeconds?: number } = {}) {
  const provider = new FakeEmailProvider(generateSyntheticMailbox({ seed: 3, perCategory: 1 }))
  const calls = { send: 0, fail: undefined as Error | undefined }
  const send = provider.send.bind(provider)
  provider.send = async (id: string) => {
    calls.send++
    await new Promise((r) => setTimeout(r, 5))
    if (calls.fail) { const e = calls.fail; calls.fail = undefined; throw e }
    return send(id)
  }
  let now = 0
  const c = new SendCoordinator(provider, { now: () => now, ...opts })
  return { c, calls, tick: (ms: number) => { now += ms } }
}

describe('one staged message is sent at most once', () => {
  it('two overlapping approvals send it once', async () => {
    const { c, calls } = setup()
    const s = await c.stage(msg())
    const r = await Promise.allSettled([c.approve(s.id, s.fingerprint), c.approve(s.id, s.fingerprint)])
    expect(calls.send).toBe(1)
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('it cannot be restaged while it is going out', async () => {
    const { c, calls } = setup()
    const s = await c.stage(msg())
    const first = c.approve(s.id, s.fingerprint)
    await expect(c.restage(s.id, msg('Other'))).rejects.toMatchObject({ code: 'not_pending' })
    await first
    expect(calls.send).toBe(1)
    expect(c.status(s.id)).toBe('sent')
  })

  it('two overlapping releases of a held message send it once, and it cannot be undone while going', async () => {
    const { c, calls, tick } = setup({ delaySeconds: 10 })
    const s = await c.stage(msg())
    await c.approve(s.id, s.fingerprint)
    tick(20_000)
    const a = c.releaseDue(), b = c.releaseDue()
    await expect(c.undo(s.id)).rejects.toMatchObject({ code: 'not_pending' })
    expect([...(await a), ...(await b)]).toEqual([s.id])
    expect(calls.send).toBe(1)
  })

  it('after a failure that may have gone out, the old approval is refused and the new one warns', async () => {
    const { c, calls } = setup()
    const s = await c.stage(msg())
    calls.fail = new Error('connection lost')
    const e = (await c.approve(s.id, s.fingerprint).catch((x) => x)) as EmailSendError
    expect(e).toMatchObject({ code: 'maybe_sent' })
    expect(e.staged!.warnings.join(' ')).toMatch(/may already have been sent/)
    expect(e.staged!.approvalText).toMatch(/may already have been sent/)
    await expect(c.approve(s.id, s.fingerprint)).rejects.toMatchObject({ code: 'needs_reapproval' })
    // Changing the text does not make the warning go away.
    const changed = await c.restage(s.id, msg('Again'))
    expect(changed.warnings.join(' ')).toMatch(/may already have been sent/)
    expect(calls.send).toBe(1)
    await c.approve(s.id, changed.fingerprint)
    expect(calls.send).toBe(2)
  })

  it('a refusal before the server keeps the approval, with no warning', async () => {
    const { c, calls } = setup()
    const s = await c.stage(msg())
    calls.fail = new EmailProviderError('not_permitted', 'Sending mail is switched off')
    await expect(c.approve(s.id, s.fingerprint)).rejects.toMatchObject({ code: 'not_permitted' })
    expect(c.status(s.id)).toBe('staged')
    await c.approve(s.id, s.fingerprint)
    expect(c.status(s.id)).toBe('sent')
  })

  it('a held message whose send fails is not retried without a fresh approval', async () => {
    const { c, calls, tick } = setup({ delaySeconds: 10 })
    const s = await c.stage(msg())
    const other = await c.stage(msg('Second'))
    await c.approve(s.id, s.fingerprint)
    await c.approve(other.id, other.fingerprint)
    tick(20_000)
    calls.fail = new Error('timeout')
    await expect(c.releaseDue()).rejects.toMatchObject({ code: 'maybe_sent' })
    expect(c.status(other.id)).toBe('sent') // one failure does not hold the others back
    expect(await c.releaseDue()).toEqual([])
    expect(calls.send).toBe(2)
    expect(c.status(s.id)).toBe('staged')
  })

  it('the warning survives a failed recipient lookup, and the new approval then sends', async () => {
    const provider = new FakeEmailProvider(generateSyntheticMailbox({ seed: 3, perCategory: 1 }))
    const threadId = (await provider.listMessages('fld-inbox', { limit: 1 })).items[0]!.threadId
    const send = provider.send.bind(provider), getThread = provider.getThread.bind(provider)
    let offline = false, calls = 0
    provider.getThread = async (id) => { if (offline) throw new Error('offline'); return getThread(id) }
    provider.send = async (id) => { if (++calls === 1) { offline = true; throw new Error('connection lost') } return send(id) }
    const c = new SendCoordinator(provider)
    const s = await c.stage({ ...msg(), threadId })
    const e = (await c.approve(s.id, s.fingerprint).catch((x) => x)) as EmailSendError
    expect(e.staged!.warnings).toEqual([expect.stringMatching(/may already have been sent/), ...s.warnings])
    await expect(c.approve(s.id, e.staged!.fingerprint)).rejects.toThrow('offline')
    expect(calls).toBe(1)
    offline = false
    await c.approve(s.id, e.staged!.fingerprint)
    expect(calls).toBe(2)
    expect(c.status(s.id)).toBe('sent')
  })

  it('a warning that changed since it was shown needs the new token, however often the old one is given', async () => {
    const provider = new FakeEmailProvider(generateSyntheticMailbox({ seed: 3, perCategory: 1 }))
    const threadId = (await provider.listMessages('fld-inbox', { limit: 1 })).items[0]!.threadId
    const getThread = provider.getThread.bind(provider)
    let empty = false
    // With nobody known on the thread, every recipient earns the warning.
    provider.getThread = async (id) => (empty ? { ...(await getThread(id)), messages: [] } : getThread(id))
    const c = new SendCoordinator(provider)
    const s = await c.stage({ ...msg(), threadId })
    empty = !s.warnings.length
    if (!empty) provider.getThread = async (id) => ({ ...(await getThread(id)), messages: [{ ...(await getThread(id)).messages[0]!, from: { address: s.message.to[0]!.address }, to: [], cc: [] }] })
    const e = (await c.approve(s.id, s.fingerprint).catch((x) => x)) as EmailSendError
    expect(e.code).toBe('needs_reapproval')
    expect(e.staged!.fingerprint).not.toBe(s.fingerprint)
    expect(e.staged!.warnings).not.toEqual(s.warnings)
    await expect(c.approve(s.id, s.fingerprint)).rejects.toMatchObject({ code: 'needs_reapproval' })
    await c.approve(s.id, e.staged!.fingerprint)
    expect(c.status(s.id)).toBe('sent')
  })
})
