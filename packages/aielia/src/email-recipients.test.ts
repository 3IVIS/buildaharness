// Every recipient the person approved is sent to, or the send fails and says who was left out. The servers are local fakes;
// nodemailer is the real one.
import { describe, it, expect, afterEach } from 'vitest'
import { createServer as createTcp, type AddressInfo, type Server, type Socket } from 'node:net'
import { createServer as createHttp } from 'node:http'
import { createResendTransport } from '@buildaharness/runtime'
import { createSmtpSender } from './email-smtp.js'
import { FakeEmailProvider, ImapFixtureServer, generateSyntheticMailbox } from './mail-testkit-contract.js'
import { ImapEmailProvider, SendCoordinator, createProviderSender } from './mail-contract.js'

const servers: Server[] = []
afterEach(() => { for (const s of servers.splice(0)) s.close() })
const listen = async (server: Server): Promise<number> => {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

/** A fake SMTP server that refuses the addresses in `refuse` at RCPT TO. */
async function smtp(refuse: string[] = []) {
  const seen = { connections: 0, messages: 0, recipients: [] as string[] }
  const port = await listen(createTcp((socket: Socket) => {
    seen.connections++
    let data = false
    let buffer = ''
    socket.write('220 fake\r\n')
    socket.on('data', (chunk) => {
      buffer += String(chunk)
      for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const rcpt = /^RCPT TO:<([^>]*)>/i.exec(line)?.[1]
        if (data) { if (line === '.') { data = false; seen.messages++; socket.write('250 queued\r\n') } }
        else if (rcpt !== undefined) {
          if (refuse.includes(rcpt)) socket.write('550 no such user\r\n')
          else { seen.recipients.push(rcpt); socket.write('250 ok\r\n') }
        } else if (/^DATA/i.test(line)) { data = true; socket.write('354 go\r\n') }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  }))
  return { seen, send: createSmtpSender({ host: '127.0.0.1', port, secure: false, from: 'me@example.org' }) }
}

const base = { to: 'a@example.org', subject: 'Hi', body: 'Text' }
const bad = [
  { to: 'not an address', cc: 'c@example.org', bcc: 'd@example.org' },
  { to: 'a@example.org', cc: 'nobody' },
  { to: 'a@example.org', bcc: 'b@example.org, broken@' },
  { to: 'a@example.org; b@example.org' },
  { to: ' , ', cc: 'c@example.org' },
]

describe('SMTP', () => {
  it('sends to every To, Cc and Bcc address', async () => {
    const { seen, send } = await smtp()
    await send({ ...base, to: 'a@example.org, b@example.org', cc: 'c@example.org', bcc: 'd@example.org' })
    expect(seen.recipients).toEqual(['a@example.org', 'b@example.org', 'c@example.org', 'd@example.org'])
  })

  it.each(bad)('sends nothing when an address is not usable: %o', async (fields) => {
    const { seen, send } = await smtp()
    await expect(send({ ...base, ...fields })).rejects.toThrow(/nothing was sent/)
    expect(seen.connections).toBe(0)
  })

  it('fails and names who was left out when the server refuses one recipient, and does not send the same message twice', async () => {
    const { seen, send } = await smtp(['c@example.org'])
    const message = { ...base, cc: 'c@example.org', bcc: 'd@example.org' }
    await expect(send(message)).rejects.toThrow(/NOT sent to: c@example\.org\. Already sent to: a@example\.org, d@example\.org/)
    await expect(send(message)).rejects.toThrow(/not sent again.*NOT sent to: c@example\.org/)
    expect(seen.messages).toBe(1)
  })

  it('fails when the server refuses every recipient', async () => {
    const { seen, send } = await smtp(['a@example.org'])
    await expect(send(base)).rejects.toThrow(/delivery via smtp failed/)
    expect(seen.messages).toBe(0)
  })
})

describe('Resend', () => {
  const resend = async () => {
    const bodies: Array<Record<string, unknown>> = []
    const port = await listen(createHttp((req, res) => {
      let body = ''
      req.on('data', (chunk) => { body += String(chunk) })
      req.on('end', () => { bodies.push(JSON.parse(body) as Record<string, unknown>); res.end('{"id":"r1"}') })
    }))
    const send = createResendTransport({ apiKey: 'k', from: 'me@example.org' }, (d) => new Error(d), `http://127.0.0.1:${port}/emails`)
    return { bodies, send }
  }

  it('hands over every address on its own', async () => {
    const { bodies, send } = await resend()
    await send({ ...base, to: 'a@example.org, b@example.org', cc: 'c@example.org' })
    expect(bodies[0]).toMatchObject({ to: ['a@example.org', 'b@example.org'], cc: ['c@example.org'] })
  })

  it.each(bad)('asks for nothing when an address is not usable: %o', async (fields) => {
    const { bodies, send } = await resend()
    await expect(send({ ...base, ...fields })).rejects.toThrow(/nothing was sent/)
    expect(bodies).toEqual([])
  })
})

describe('the account’s own provider', () => {
  const to = [{ address: 'a@example.org' }]
  const staged = { to, cc: [], bcc: [], subject: 'Hi', textBody: 'Text' }

  it('stages nothing with an unusable To, Cc or Bcc', async () => {
    const coordinator = new SendCoordinator(new FakeEmailProvider())
    const junk = [{ address: 'nobody' }]
    for (const over of [{ to: junk }, { cc: junk }, { bcc: junk }]) await expect(coordinator.stage({ ...staged, ...over })).rejects.toMatchObject({ code: 'bad_address' })
    const ok = await coordinator.stage(staged)
    await expect(coordinator.restage(ok.id, { ...staged, bcc: junk })).rejects.toMatchObject({ code: 'bad_address' })
  })

  it('createProviderSender creates no draft with an unusable address', async () => {
    const provider = new FakeEmailProvider()
    for (const fields of bad) await expect(createProviderSender(provider)({ ...base, ...fields })).rejects.toThrow()
    expect((await provider.listMessages('fld-sent', { limit: 1000 })).items.some((m) => m.subject === 'Hi')).toBe(false)
  })

  const imap = () => {
    const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 3 }), {})
    const provider = new ImapEmailProvider({ account: { id: 'acc', provider: 'imap', address: 'me@example.org', displayName: 'Me', aieliaMayRead: true, excludedFolders: [], excludedSenders: [] }, transport: server })
    return { server, provider }
  }

  it('IMAP refuses a draft with an unusable Cc or Bcc', async () => {
    const { provider } = imap()
    for (const over of [{ cc: [{ address: 'nobody' }] }, { bcc: [{ address: 'nobody' }] }]) {
      await expect(provider.createDraft({ to, subject: 'Hi', textBody: 'Text', ...over })).rejects.toMatchObject({ code: 'invalid_argument' })
    }
  })

  it('IMAP keeps a blind copy whose name has a comma', async () => {
    const { server, provider } = imap()
    const draft = await provider.createDraft({ to, bcc: [{ address: 'j@example.org', name: 'Doe, Jane' }], subject: 'Hi', textBody: 'Text' })
    await provider.send(draft.id)
    expect(server.sentMail[0]!.recipients).toEqual(['a@example.org', 'j@example.org'])
  })

  it('IMAP sends nothing when a stored draft holds an unusable recipient', async () => {
    const { server, provider } = imap()
    const draft = await provider.createDraft({ to, cc: [{ address: 'c@example.org' }], subject: 'Hi', textBody: 'Text' })
    // As another mail program might have saved it.
    for (const box of server.boxes.values()) for (const m of box.msgs) m.raw = m.raw.replace('c@example.org', 'nobody')
    await expect(provider.send(draft.id)).rejects.toThrow(/nothing was sent: "nobody"/)
    expect(server.sentMail).toEqual([])
  })
})
