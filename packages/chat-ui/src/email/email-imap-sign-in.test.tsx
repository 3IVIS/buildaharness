import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { resolveConfig, FixtureLocalSource, generateSyntheticMailbox, ImapFixtureServer, type AccountSettings, type MailInvoke } from '@buildaharness/aielia'

const config = resolveConfig({ llmBackend: 'anthropic', apiKey: 'k' }).config
vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({}) }))
afterEach(() => { cleanup() })

/** The Rust side, faked: a keychain, a host allow-list and an IMAP server behind mail_imap_run. */
function fakeRemote(good = 'right-app-password') {
  const keychain = new Map<string, string>(); const hosts = new Map<string, Set<string>>(); const raw = new Map<string, unknown>(); const calls: string[] = []
  const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 5 }), {})
  const invoke: MailInvoke = async <T,>(cmd: string, a: Record<string, unknown> = {}) => {
    calls.push(cmd); const id = a.accountId as string
    if (cmd === 'mail_register_host') { (hosts.get(id) ?? hosts.set(id, new Set()).get(id)!).add(a.host as string); return undefined as T }
    if (cmd === 'mail_imap_set_password') { keychain.set(id, a.password as string); return undefined as T }
    if (cmd === 'mail_imap_clear_password') { keychain.delete(id); return undefined as T }
    if (cmd === 'mail_imap_run') {
      if (keychain.get(id) !== good) throw 'sign_in_failed: bad credentials'
      const cmds = (a.commands as Array<{ command: string; literal: string | null }>).map((c) => ({ command: c.command, ...(c.literal ? { literal: c.literal } : {}) }))
      return { responses: await server.run(cmds) } as T
    }
    throw `bad_request: ${cmd}`
  }
  const settings: AccountSettings = { getSetting: async (k) => raw.get(k), setSetting: async (k, v) => { raw.set(k, structuredClone(v)) } }
  return { remoteKit: { invoke, settings }, keychain, raw, calls }
}
const localKit = () => ({ source: new FixtureLocalSource(generateSyntheticMailbox({ seed: 2 })) })

async function openForm(r: ReturnType<typeof fakeRemote>) {
  const { default: EmailHost } = await import('./EmailHost')
  render(<EmailHost config={config} onClose={() => undefined} localKit={localKit()} remoteKit={r.remoteKit} />)
  await screen.findByText(/These messages are invented/)
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  fireEvent.click(await screen.findByRole('button', { name: /iCloud, Fastmail, Yahoo or another mail provider/ }))
  return screen.findByRole('region', { name: 'Sign in with an app password' })
}

describe('Email host: sign in with an app password (IMAP)', () => {
  it('Connect lists every route, with the unbuilt ones disabled and explained', async () => {
    const r = fakeRemote()
    const { default: EmailHost } = await import('./EmailHost')
    render(<EmailHost config={config} onClose={() => undefined} localKit={localKit()} remoteKit={r.remoteKit} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    const list = await screen.findByRole('region', { name: 'Connect your mail' })
    expect(within(list).getByRole('button', { name: /Mail already on this computer/ })).toBeEnabled()
    for (const n of ['Gmail', 'Outlook or Microsoft 365', 'Proton Mail', 'Import a file']) expect(within(list).getByRole('button', { name: n })).toBeDisabled()
  })

  it('a right password opens the real mailbox, keeps the password only in the keychain, and leaves send and delete off', async () => {
    const r = fakeRemote()
    const form = await openForm(r)
    fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
    const pw = within(form).getByLabelText(/App password/) as HTMLInputElement
    fireEvent.change(pw, { target: { value: 'right-app-password' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
    await waitFor(() => expect(screen.getAllByText(/Fastmail: me@example\.org/).length).toBeGreaterThan(0))
    expect([...r.keychain.values()]).toEqual(['right-app-password'])
    expect(JSON.stringify([...r.raw.values()])).not.toContain('right-app-password')
    const rec = (r.raw.get('email.accounts.v1') as Array<{ permissions: unknown }>)[0]!
    expect(rec.permissions).toEqual({ move: true, send: false, delete: false })
  })

  it('a wrong password shows a plain sentence, clears the field and stores nothing', async () => {
    const r = fakeRemote()
    const form = await openForm(r)
    fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
    const pw = within(form).getByLabelText(/App password/) as HTMLInputElement
    fireEvent.change(pw, { target: { value: 'nope-nope' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/refused the user name or password/)
    expect(alert.textContent).not.toContain('nope-nope')
    await waitFor(() => expect(pw.value).toBe(''))
    expect(r.keychain.size).toBe(0)
    expect(r.raw.size).toBe(0)
  })

  it('a typed server must be a plain host name', async () => {
    const r = fakeRemote()
    const form = await openForm(r)
    fireEvent.change(within(form).getByLabelText(/Mail provider/), { target: { value: 'other' } })
    fireEvent.change(within(form).getByLabelText(/Incoming server/), { target: { value: 'https://imap.example.com:993' } })
    fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
    fireEvent.change(within(form).getByLabelText(/App password/), { target: { value: 'x' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/plain name/)
    expect(r.calls).toEqual([])
  })

  it('Apple Mail is still reachable from the same list', async () => {
    const r = fakeRemote()
    const { default: EmailHost } = await import('./EmailHost')
    render(<EmailHost config={config} onClose={() => undefined} localKit={localKit()} remoteKit={r.remoteKit} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    fireEvent.click(await screen.findByRole('button', { name: /Mail already on this computer/ }))
    expect(await screen.findByRole('button', { name: 'Use these accounts' })).toBeTruthy()
  })
})
