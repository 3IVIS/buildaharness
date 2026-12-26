import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { resolveConfig, FixtureLocalSource, generateSyntheticMailbox, ImapFixtureServer, type AccountSettings, type MailInvoke } from '@buildaharness/aielia'

const config = resolveConfig({ llmBackend: 'anthropic', apiKey: 'k' }).config
vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({}) }))
afterEach(() => { cleanup() })

/** The Rust side, faked: a keychain, a host allow-list and an IMAP server behind mail_imap_run. */
function fakeRemote(good = 'right-app-password', now?: string) {
  const keychain = new Map<string, string>(); const hosts = new Map<string, Set<string>>(); const raw = new Map<string, unknown>(); const calls: string[] = []
  const server = new ImapFixtureServer(generateSyntheticMailbox({ seed: 5, ...(now ? { now } : {}) }), {})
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
const localKit = (suggest = true) => ({
  source: new FixtureLocalSource(generateSyntheticMailbox({ seed: 2 })),
  ...(suggest ? { listImapSuggestions: async () => [
    { accountId: 'A1', label: 'Work', address: 'phy@example.org', user: 'phy@example.org', imapHost: 'imap.ionos.de', smtpHost: 'smtp.ionos.de', supported: true },
    { accountId: 'B2', label: 'Old POP', address: 'old@example.org', user: 'old@example.org', imapHost: 'pop.example.org', smtpHost: '', supported: false, reason: 'This is a POP account. Aielia needs IMAP.' },
  ] } : {}),
})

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

  it('a signed-in account with send off can delete to Trash and undo, and offers Save to Drafts rather than Send', async () => {
    const r = fakeRemote('right-app-password', new Date().toISOString())
    const form = await openForm(r)
    fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
    fireEvent.change(within(form).getByLabelText(/App password/), { target: { value: 'right-app-password' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
    await waitFor(() => expect(screen.getAllByText(/Fastmail: me@example\.org/).length).toBeGreaterThan(0))
    const row = (): HTMLElement => screen.getAllByRole('option').find((o) => o.classList.contains('mlist__row'))!
    await waitFor(() => expect(row()).toBeTruthy())
    fireEvent.click(row())
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
    expect(screen.getByRole('button', { name: 'Save to Drafts' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Review and send' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Delete (moves to Trash)' }))
    expect(await screen.findByText(/Moved \d+ messages? to Trash\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull())
    expect(screen.queryByText(/could not be undone/)).toBeNull()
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

  it('Fill in from Apple Mail takes the address and servers from Mail, lists unusable accounts with the reason, and still needs only the password', async () => {
    const r = fakeRemote()
    const form = await openForm(r)
    fireEvent.click(within(form).getByRole('button', { name: /Fill in from an account in Apple Mail/ }))
    const list = await within(form).findByRole('list', { name: 'Accounts in Apple Mail' })
    expect(within(list).getByRole('button', { name: /Old POP/ })).toBeDisabled()
    expect(within(list).getByText(/POP account/)).toBeTruthy()
    fireEvent.click(within(list).getByRole('button', { name: /Work \(phy@example\.org\)/ }))
    expect((within(form).getByLabelText(/Email address/) as HTMLInputElement).value).toBe('phy@example.org')
    expect((within(form).getByLabelText(/Incoming server/) as HTMLInputElement).value).toBe('imap.ionos.de')
    expect((within(form).getByLabelText(/Outgoing server/) as HTMLInputElement).value).toBe('smtp.ionos.de')
    expect((within(form).getByLabelText(/App password/) as HTMLInputElement).value).toBe('')
    expect(within(form).getByRole('button', { name: 'Test and connect' })).toBeDisabled()
  })

  it('signed in but the first read fails: says the account is saved, offers to open it, and that works', async () => {
    const r = fakeRemote()
    const real = r.remoteKit.invoke
    let drop = true
    r.remoteKit.invoke = (async (cmd: string, a: Record<string, unknown>) => {
      if (drop && cmd === 'mail_imap_run' && (a.commands as Array<{ command: string }>).some((c) => c.command.startsWith('UID '))) throw 'network_error: the mail server closed the connection'
      return real(cmd, a)
    }) as MailInvoke
    const form = await openForm(r)
    fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
    fireEvent.change(within(form).getByLabelText(/App password/), { target: { value: 'right-app-password' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/signed in and me@example\.org is saved, but its mail could not be read: The mail server could not be reached/)
    drop = false
    fireEvent.click(screen.getByRole('button', { name: /^Open .*me@example\.org/ }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Connect your mail' })).toBeNull())
  })

  it('tells the owner how little is downloaded', async () => {
    const form = await openForm(fakeRemote())
    expect(within(form).getByText(/Older mail is never fetched/)).toBeTruthy()
  })

  it('account settings: send and delete start off, a change is saved, and disconnect removes the password and the account', async () => {
    const r = fakeRemote()
    const form = await openForm(r)
    fireEvent.change(within(form).getByLabelText(/Email address/), { target: { value: 'me@example.org' } })
    fireEvent.change(within(form).getByLabelText(/App password/), { target: { value: 'right-app-password' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Test and connect' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Email settings' }))
    await screen.findByRole('checkbox', { name: /^Move mail/ })
    const box = (name: RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement
    expect([box(/^Move mail/).checked, box(/^Send mail/).checked, box(/^Delete mail for good/).checked]).toEqual([true, false, false])
    const saved = () => (r.raw.get('email.accounts.v1') as Array<{ permissions: unknown }>)
    fireEvent.click(box(/^Move mail/))
    await waitFor(() => expect(saved()[0]!.permissions).toEqual({ move: false, send: false, delete: false }))
    await waitFor(() => expect(box(/^Move mail/).checked).toBe(false))
    expect(screen.getByText(/Read-only: nothing is sent or changed/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect me@example.org' }))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await screen.findByText(/These messages are invented/)
    expect(r.keychain.size).toBe(0)
    expect(saved()).toEqual([])
    expect(screen.queryByRole('checkbox', { name: /^Move mail/ })).toBeNull()
  })
})
