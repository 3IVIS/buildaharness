// The SMTP transport really sends mail: what reaches the server, and how a failure is reported. nodemailer is replaced; nothing is connected.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createSmtpSender } from './email-smtp.js'
import { EmailDeliveryError } from './email.js'

const sendMail = vi.fn()
const close = vi.fn()
const createTransport = vi.fn(() => ({ sendMail, close }))
vi.mock('nodemailer', () => ({ createTransport: (...a: unknown[]) => (createTransport as (...x: unknown[]) => unknown)(...a) }))

const send = (port = 587, extra: { secure?: boolean } = {}) =>
  createSmtpSender({ host: 'smtp.example.org', port, from: 'me@example.org', auth: { user: 'u', pass: 'p' }, ...extra })
const message = { to: 'a@example.org', subject: 'Hi', body: 'Text' }

beforeEach(() => {
  vi.clearAllMocks()
  sendMail.mockImplementation(async (m: { to: string[]; cc: string[]; bcc: string[] }) => ({ messageId: '<1@example.org>', accepted: [...m.to, ...m.cc, ...m.bcc], rejected: [] }))
})

describe('createSmtpSender', () => {
  it('sends the message as given, from the configured address, and closes the connection', async () => {
    await expect(send()({ ...message, cc: 'c@example.org', bcc: 'b@example.org' })).resolves.toEqual({ provider: 'smtp', id: '<1@example.org>' })
    expect(createTransport).toHaveBeenCalledWith({ host: 'smtp.example.org', port: 587, secure: false, auth: { user: 'u', pass: 'p' } })
    expect(sendMail).toHaveBeenCalledWith({ from: 'me@example.org', to: ['a@example.org'], cc: ['c@example.org'], bcc: ['b@example.org'], subject: 'Hi', text: 'Text' })
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('uses TLS from the start on port 465, unless the setting says otherwise, and the message’s own sender', async () => {
    await send(465)({ ...message, from: 'other@example.org' })
    await send(465, { secure: false })(message)
    await send(2525, { secure: true })(message)
    expect(createTransport.mock.calls.map((c) => (c as unknown as [{ secure: boolean }])[0].secure)).toEqual([true, false, true])
    expect(sendMail.mock.calls[0]![0]).toMatchObject({ from: 'other@example.org' })
  })

  it('reports a refused message as a delivery error with the server’s words, and still closes', async () => {
    sendMail.mockRejectedValue(new Error('554 message refused'))
    const failed = send()(message)
    await expect(failed).rejects.toBeInstanceOf(EmailDeliveryError)
    await expect(failed).rejects.toThrow(/554 message refused/)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
