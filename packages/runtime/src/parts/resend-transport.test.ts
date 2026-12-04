import { describe, expect, it, vi } from 'vitest'
import { createResendTransport } from './resend-transport'

const OPTS = { apiKey: 'k', from: 'me@x.io' }
const MSG = { to: 'a@b.co', subject: 's', body: 'b' }
const err = (d: string) => new Error(`failed: ${d}`)
const res = (ok: boolean, status: number, text: string) => ({ ok, status, text: async () => text, json: async () => JSON.parse(text) }) as unknown as Response

describe('resend transport', () => {
  it('posts the message with the key and returns the id', async () => {
    const f = vi.fn(async () => res(true, 200, '{"id":"m1"}'))
    const send = createResendTransport({ ...OPTS, fetchImpl: f as unknown as typeof fetch }, err)
    expect(await send({ ...MSG, cc: 'c@d.co', bcc: 'e@f.co' })).toEqual({ provider: 'resend', id: 'm1' })
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.headers.Authorization).toBe('Bearer k')
    expect(JSON.parse(init.body)).toEqual({ from: 'me@x.io', to: ['a@b.co'], subject: 's', text: 'b', cc: ['c@d.co'], bcc: ['e@f.co'] })
  })
  it('turns a network failure and a refusal into the app error', async () => {
    const down = createResendTransport({ ...OPTS, fetchImpl: (async () => { throw new Error('offline') }) as unknown as typeof fetch }, err)
    await expect(down(MSG)).rejects.toThrow('failed: offline')
    const refused = createResendTransport({ ...OPTS, fetchImpl: (async () => res(false, 422, 'bad from')) as unknown as typeof fetch }, err)
    await expect(refused(MSG)).rejects.toThrow('failed: HTTP 422 — bad from')
  })
  it('keeps no id when the answer has none', async () => {
    const send = createResendTransport({ ...OPTS, fetchImpl: (async () => res(true, 200, '{}')) as unknown as typeof fetch }, err)
    expect(await send(MSG)).toEqual({ provider: 'resend', id: undefined })
  })
})
