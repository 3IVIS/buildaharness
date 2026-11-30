// The `mailCatchUpFlow` setting has to reach the one place that chooses between the loop and the flow, from every way in.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { InMemoryEmailCache } from '../email/cache.js'
import { FakeEmailProvider } from '../email/fake-provider.js'
import { OfflineEmailSession, sampleTriageModel } from '../email/offline-session.js'
import { syncAccount } from '../email/sync.js'
import { generateSyntheticMailbox } from '../email/synthetic-mailbox.js'
import { EmailWorkbench } from '../email/workbench.js'
import { envOverridesFrom } from '../config-keys.js'
import * as flowRun from './run.js'

vi.mock('./run.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./run.js')>()
  return { runCatchUpFlow: vi.fn(real.runCatchUpFlow) }
})

const NOW = '2026-11-02T00:00:00.000Z'
const mailbox = generateSyntheticMailbox()

async function workbench(catchUpFlow?: boolean) {
  const provider = new FakeEmailProvider(mailbox)
  const cache = new InMemoryEmailCache()
  await syncAccount(provider, cache)
  const steps: string[] = []
  const wb = new EmailWorkbench({ provider, cache, model: sampleTriageModel(mailbox.categoryByThread), now: () => NOW, onEvent: (e) => { if (e.kind === 'step') steps.push(e.text) }, ...(catchUpFlow === undefined ? {} : { catchUpFlow }) })
  await wb.refresh()
  return { wb, steps }
}

describe('the mailCatchUpFlow setting', () => {
  beforeEach(() => { vi.mocked(flowRun.runCatchUpFlow).mockClear() })

  it('is off unless asked for, in the mailbox workbench and in the offline session', async () => {
    const { wb } = await workbench()
    await wb.catchUp('all')
    await new OfflineEmailSession({ mailbox, now: () => NOW }).catchUp('all')
    expect(flowRun.runCatchUpFlow).not.toHaveBeenCalled()
  })

  it('runs the flow from the workbench, says so, and gives what the loop gives', async () => {
    const on = await workbench(true)
    const off = await workbench(false)
    expect(await on.wb.catchUp('all')).toEqual(await off.wb.catchUp('all'))
    expect(flowRun.runCatchUpFlow).toHaveBeenCalledTimes(1)
    expect(on.steps.some((s) => s.includes('new flow'))).toBe(true)
    expect(off.steps.some((s) => s.includes('new flow'))).toBe(false)
  })

  it('runs the flow from the offline session', async () => {
    const session = new OfflineEmailSession({ mailbox, now: () => NOW, catchUpFlow: true })
    await session.catchUp('all')
    expect(flowRun.runCatchUpFlow).toHaveBeenCalledTimes(1)
  })

  it('can be pinned by an environment variable on both surfaces', () => {
    expect(envOverridesFrom({ ASSISTANT_MAIL_CATCHUP_FLOW: '1' }, 'cli')).toEqual({ mailCatchUpFlow: true })
    expect(envOverridesFrom({ VITE_ASSISTANT_MAIL_CATCHUP_FLOW: 'true' }, 'vite')).toEqual({ mailCatchUpFlow: true })
  })
})
