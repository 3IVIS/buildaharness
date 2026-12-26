import { describe, it, expect } from 'vitest'
import { createMailboxEmailApp } from './app.js'
import { resultOf } from '../mail-contract.js'
import { createMailJobRecorder, forgetMailActivity, loadMailActivity, MAIL_ACTIVITY_KEY, runMailJob } from './mail-spend.js'
import { EmailWorkbench } from './workbench.js'
import { InMemoryEmailCache, syncForWindow } from '../mail-contract.js'
import { FakeEmailProvider, generateSyntheticMailbox } from '../mail-testkit-contract.js'

const memory = () => {
  const data = new Map<string, unknown>()
  return { data, getSetting: async (k: string) => data.get(k), setSetting: async (k: string, v: unknown) => { data.set(k, v) } }
}
const spend = () => ({ usd: 0, calls: 0 })

async function appWith(model: (system: string, user: string) => Promise<string>, store: ReturnType<typeof memory>) {
  const provider = new FakeEmailProvider(generateSyntheticMailbox())
  const cache = new InMemoryEmailCache()
  const now = '2026-11-02T00:00:00.000Z'
  await syncForWindow(provider, cache, memory(), 'all', { now: new Date(now) })
  const workbench = new EmailWorkbench({ provider, cache, model, now: () => now, window: 'all' })
  await workbench.refresh()
  return { app: createMailboxEmailApp({ provider, workbench, record: createMailJobRecorder({ store, spend }) }), workbench }
}

describe('the Email activity log', () => {
  it('records one app action once, with nothing from the mail, and none for an action without the model', async () => {
    const store = memory()
    const { app, workbench } = await appWith(async () => 'It asks for a report.', store)
    const thread = workbench.inboxThreads()[0]!
    await resultOf(app.start('todo', {}))
    const r = await resultOf(app.start('oneLine', { threadId: thread.thread.id }))
    expect(r).toMatchObject({ ok: true })
    const records = await loadMailActivity(store)
    expect(records).toMatchObject([{ kind: 'mail:summarise', outcome: 'done' }])
    expect(Object.keys(records[0]!).sort()).toEqual(['at', 'calls', 'kind', 'ms', 'outcome', 'usd'])
    const kept = JSON.stringify(store.data.get(MAIL_ACTIVITY_KEY))
    for (const secret of [thread.thread.subject, thread.messages[0]!.from.address, 'report']) expect(kept).not.toContain(secret)
  })

  it('a failed action is recorded as failed and fails as before', async () => {
    const store = memory()
    const { app } = await appWith(async () => { throw new Error('secret words') }, store)
    await expect(resultOf(app.start('catchUp', { window: 'all' }))).rejects.toThrow(/The AI did not answer.*secret words/)
    expect(await loadMailActivity(store)).toMatchObject([{ kind: 'mail:triage', outcome: 'failed' }])
    expect(JSON.stringify(store.data.get(MAIL_ACTIVITY_KEY))).not.toContain('secret')
  })

  it('passes the value or the very same error on, and records a stop as stopped', async () => {
    const store = memory()
    const error = new Error('x')
    await expect(runMailJob({ store, spend, kind: 'draft' }, async () => { throw error })).rejects.toBe(error)
    expect(await runMailJob({ store, spend, kind: 'triage', stopped: () => true }, async () => 7)).toBe(7)
    await expect(runMailJob({ store, spend, kind: 'chat', stopped: () => true }, async () => { throw error })).rejects.toBe(error)
    expect((await loadMailActivity(store)).map((r) => r.outcome)).toEqual(['failed', 'stopped', 'stopped'])
  })

  it('keeps both of two jobs that end together', async () => {
    const store = memory()
    await Promise.all([runMailJob({ store, spend, kind: 'triage' }, async () => 1), runMailJob({ store, spend, kind: 'draft' }, async () => 2)])
    expect(await loadMailActivity(store)).toHaveLength(2)
  })

  it('a job running across a delete of all data writes nothing afterwards', async () => {
    const store = memory()
    let finish!: () => void
    const running = runMailJob({ store, spend, kind: 'triage' }, () => new Promise<void>((r) => { finish = r }))
    await new Promise((r) => setTimeout(r))
    forgetMailActivity(store)
    store.data.delete(MAIL_ACTIVITY_KEY)
    finish()
    await running
    expect(store.data.has(MAIL_ACTIVITY_KEY)).toBe(false)
    await runMailJob({ store, spend, kind: 'triage' }, async () => undefined)
    expect(await loadMailActivity(store)).toHaveLength(1)
  })
})
