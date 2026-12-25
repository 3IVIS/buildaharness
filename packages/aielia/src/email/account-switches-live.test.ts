// The switches of a signed-in account reach the provider that is already open, in both directions.
import { describe, it, expect } from 'vitest'
import { createEmailAccountsApp } from './accounts-app.js'
import { resultOf, generateSyntheticMailbox, ImapFixtureServer, type MailInvoke, type RemovableSettings, type AccountPermissions, type EmailProvider } from '../index.js'

function make() {
  const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 5 }), {})
  const raw = new Map<string, unknown>()
  let failSave = false
  const settings: RemovableSettings = {
    getSetting: async (k) => raw.get(k),
    setSetting: async (k, v) => { if (failSave) throw new Error('disk full'); raw.set(k, structuredClone(v)) },
  }
  const invoke: MailInvoke = async <T,>(cmd: string, a: Record<string, unknown> = {}) =>
    (cmd === 'mail_imap_run' ? { responses: await server.run((a.commands as Array<{ command: string; literal?: string }>).map((c) => ({ command: c.command, ...(c.literal ? { literal: c.literal } : {}) }))) } : undefined) as T
  const accounts = createEmailAccountsApp({ settings, invoke: () => invoke })
  return { accounts, failSaving: () => { failSave = true } }
}

const off: AccountPermissions = { move: true, send: false, delete: false }
const on: AccountPermissions = { move: true, send: true, delete: false }
/** What a send of a draft that does not exist ends in: refused by the switch, or reaching the server. */
const send = async (p: EmailProvider): Promise<'refused' | 'reached'> => {
  try { await p.send('nothing'); return 'reached' } catch (e) { return (e as { code?: string }).code === 'not_permitted' ? 'refused' : 'reached' }
}

async function signedIn() {
  const m = make()
  const run = <K extends Parameters<typeof m.accounts.app.start>[0]>(name: K, input?: unknown) => resultOf(m.accounts.app.start(name, input))
  const r = await run('signInImap', { preset: 'fastmail', address: 'me@example.org', password: 'x', windowDays: 30 })
  if (!r.ok) throw new Error(r.message)
  return { ...m, run, id: r.record.id, provider: m.accounts.providerOf(r.record.id)! }
}

describe('account switches and the open provider', () => {
  it('a switch turned on, then off, is followed by the provider signed in with', async () => {
    const { run, id, provider } = await signedIn()
    expect(await send(provider)).toBe('refused')
    await run('setSwitches', { id, permissions: on })
    expect(await send(provider)).toBe('reached')
    await run('setSwitches', { id, permissions: off })
    expect(await send(provider)).toBe('refused')
  })

  it('also by a provider still open after the account was opened again', async () => {
    const { run, accounts, id, provider } = await signedIn()
    await run('reopenImap', { id })
    await run('setSwitches', { id, permissions: on })
    expect([await send(provider), await send(accounts.providerOf(id)!)]).toEqual(['reached', 'reached'])
    await run('setSwitches', { id, permissions: off })
    expect([await send(provider), await send(accounts.providerOf(id)!)]).toEqual(['refused', 'refused'])
  })

  it('off takes effect before it is saved, and stays off when saving fails', async () => {
    const { run, accounts, id, provider, failSaving } = await signedIn()
    await run('setSwitches', { id, permissions: on })
    accounts.restrictSwitches(id, off)
    expect(await send(provider)).toBe('refused')
    await run('setSwitches', { id, permissions: on })
    failSaving()
    await expect(run('setSwitches', { id, permissions: off })).rejects.toThrow()
    expect(await send(provider)).toBe('refused')
  })

  it('on does not take effect when saving fails', async () => {
    const { run, id, provider, failSaving } = await signedIn()
    failSaving()
    await expect(run('setSwitches', { id, permissions: on })).rejects.toThrow()
    expect(await send(provider)).toBe('refused')
  })
})
