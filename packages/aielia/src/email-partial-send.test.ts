// An SMTP server that takes only some recipients: the approval is used up, the person is told who got it and who did not, and no later
// yes (not after a restart either) sends it again. The server is a local fake; nodemailer is the real one.
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { nodeFsBackend } from '@buildaharness/app-node'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { applyPendingAction, stagePendingAction, loadPendingAction } from './file-tools.js'
import { createSmtpSender } from './email-smtp.js'
import { createTransportProvider, SendCoordinator } from './mail-contract.js'

const servers: Server[] = []
afterEach(() => { for (const s of servers.splice(0)) s.close() })

async function smtp(refuse: string[]) {
  const seen = { messages: 0 }
  const server = createServer((socket: Socket) => {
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
        else if (rcpt !== undefined) socket.write(refuse.includes(rcpt) ? '550 no such user\r\n' : '250 ok\r\n')
        else if (/^DATA/i.test(line)) { data = true; socket.write('354 go\r\n') }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  /** A new sender each time, as a restarted app has: nothing remembered in memory. */
  return { seen, sender: () => createSmtpSender({ host: '127.0.0.1', port, secure: false, from: 'me@example.org' }) }
}

const message = { to: 'a@example.org', cc: 'c@example.org', subject: 'Hi', body: 'Text' }

describe('a partly delivered email', () => {
  it('closes the staged record, so a restarted app cannot send it again', async () => {
    const server = await smtp(['c@example.org'])
    const root = await mkdtemp(join(tmpdir(), 'partial-'))
    const { id } = await stagePendingAction(nodeFsBackend(), root, { kind: 'email', ...message })
    const applied = await applyPendingAction(nodeFsBackend(), root, id, { sendEmail: server.sender() })
    expect(applied).toMatchObject({ kind: 'email', partial: { sentTo: ['a@example.org'], notSentTo: ['c@example.org'] } })
    expect(await loadPendingAction(nodeFsBackend(), root, id)).toBeUndefined()
    await expect(applyPendingAction(nodeFsBackend(), root, id, { sendEmail: server.sender() })).rejects.toThrow(/No pending action/)
    expect(server.seen.messages).toBe(1)
  })

  it('leaves the record to be approved again when nobody took it', async () => {
    const server = await smtp(['a@example.org', 'c@example.org'])
    const root = await mkdtemp(join(tmpdir(), 'partial-'))
    const { id } = await stagePendingAction(nodeFsBackend(), root, { kind: 'email', ...message })
    await expect(applyPendingAction(nodeFsBackend(), root, id, { sendEmail: server.sender() })).rejects.toThrow()
    expect(await loadPendingAction(nodeFsBackend(), root, id)).toBeDefined()
    expect(server.seen.messages).toBe(0)
  })

  it('tells the person who got it and who did not, and refuses the same yes after a restart', async () => {
    const server = await smtp(['c@example.org'])
    const root = await mkdtemp(join(tmpdir(), 'partial-'))
    const memory = new InMemoryAdapter()
    const reminderStore = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: `r-${root}` }))
    const start = () => PersonalAssistant.create({
      llmClient: createScriptedLLMClient({ responses: [{ content: '', toolCalls: [{ id: 't', name: 'send_email', input: message }] }, 'Sent in part.'] }),
      memory, reminderStore,
      actionTools: { backend: nodeFsBackend(), workspaceRoot: root, sendEmail: server.sender() },
    })
    const first = await start()
    const paused = await first.turn('mail them', { sessionId: 's' })
    expect(paused.pendingActionKind).toBe('email')
    const done = await first.turn('mail them', { sessionId: 's', approved: true, pendingActionId: paused.pendingActionId })
    expect(done.status).toBe('ok')
    // Said to the person ahead of the model's own words, which here claim less than happened.
    expect(done.reply).toContain('Sent to: a@example.org. NOT sent to: c@example.org.')
    expect(done.reply).toContain('Sent in part.')
    const transcript = JSON.stringify(await memory.get('transcript:s'))
    expect(transcript).toContain('NOT sent to c@example.org')

    const restarted = await start()
    expect(await restarted.getPendingApproval('s')).toBeUndefined()
    await restarted.turn('mail them', { sessionId: 's', approved: true, pendingActionId: paused.pendingActionId }).catch(() => undefined)
    expect(server.seen.messages).toBe(1)
  })

  it('is final in the send coordinator that routines use: not offered for approval again', async () => {
    const server = await smtp(['c@example.org'])
    const send = server.sender()
    const coordinator = new SendCoordinator(createTransportProvider((m) => send(m)))
    const staged = await coordinator.stage({ to: [{ address: 'a@example.org' }], cc: [{ address: 'c@example.org' }], bcc: [], subject: 'Hi', textBody: 'Text' })
    await expect(coordinator.approve(staged.id, staged.fingerprint)).rejects.toMatchObject({ code: 'partly_sent', message: expect.stringContaining('Sent to: a@example.org. NOT sent to: c@example.org') })
    await expect(coordinator.approve(staged.id, staged.fingerprint)).rejects.toMatchObject({ code: 'not_pending' })
    expect(server.seen.messages).toBe(1)
  })
})
