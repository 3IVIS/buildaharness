// The catch-up as a flow must do what the loop it replaces does: the same calls, records, result and progress.
import { describe, it, expect } from 'vitest'
import { InMemoryEmailCache } from '../email/cache.js'
import { catchUpFlowEnabled, runCatchUp, runCatchUpLoop, type CatchUpDeps, type CatchUpProgress } from '../email/catch-up.js'
import { FakeEmailProvider } from '../email/fake-provider.js'
import { sampleTriageModel } from '../email/offline-session.js'
import { syncAccount } from '../email/sync.js'
import { generateSyntheticMailbox } from '../email/synthetic-mailbox.js'
import type { Triage } from '../email/model.js'
import { InMemoryTriageStore, overrideTriage, type TriageModel } from '../email/triage.js'
import { mailReviewNodes } from './nodes.js'
import * as flowModule from './run.js'
import flow from './catch-up.flow.json'
import { validateFlow } from '@buildaharness/nodes'

const NOW = '2026-01-20T12:00:00.000Z'
const mailbox = generateSyntheticMailbox()

async function world() {
  const provider = new FakeEmailProvider(mailbox)
  const cache = new InMemoryEmailCache()
  await syncAccount(provider, cache)
  return { account: provider.account, cache }
}

interface Observed {
  result: unknown
  calls: [string, string][]
  records: unknown[]
  progress: CatchUpProgress[]
}

async function observe(run: typeof runCatchUp, answer: (n: number, base: TriageModel) => TriageModel | undefined, extra: Partial<CatchUpDeps> = {}, prepare?: (store: InMemoryTriageStore) => Promise<void>): Promise<Observed> {
  const { account, cache } = await world()
  const store = new InMemoryTriageStore()
  await prepare?.(store)
  const base = sampleTriageModel(mailbox.categoryByThread)
  const calls: [string, string][] = []
  const progress: CatchUpProgress[] = []
  const model: TriageModel = async (system, user) => {
    calls.push([system, user])
    return (answer(calls.length, base) ?? base)(system, user)
  }
  const result = await run({ account, cache, store, model, now: () => NOW, batchSize: 4, onProgress: (p) => progress.push(p), ...extra })
  const threads = await cache.listThreads(undefined, { offset: 0, limit: 500 })
  const records = await Promise.all(threads.items.map((t) => store.get(t.id)))
  return { result, calls, records, progress }
}

const both = async (...args: Parameters<typeof observe> extends [unknown, ...infer R] ? R : never) => ({
  loop: await observe(runCatchUpLoop, ...args),
  flow: await observe(flowModule.runCatchUpFlow, ...args),
})

describe('the catch-up flow', () => {
  it('is wired as its nodes declare', () => {
    expect(validateFlow(flow, mailReviewNodes)).toEqual([])
  })

  it('makes the same calls and writes the same records as the loop', async () => {
    const { loop, flow: viaFlow } = await both(() => undefined)
    expect(loop.calls.length).toBeGreaterThan(1)
    expect(viaFlow).toEqual(loop)
  })

  it('treats a failed call and an unusable answer the same way', async () => {
    const { loop, flow: viaFlow } = await both((n) => {
      if (n === 1) return async () => Promise.reject(new Error('down'))
      if (n === 2) return async () => 'no JSON here'
      return undefined
    })
    expect(loop.result).toMatchObject({ failedCalls: 2 })
    expect(viaFlow).toEqual(loop)
  })

  it('skips reviewed threads and keeps a correction the user made', async () => {
    const first = (await observe(runCatchUpLoop, () => undefined)).records.find((r): r is Triage => !!r)!
    const { loop, flow: viaFlow } = await both(
      () => undefined,
      {},
      async (store) => {
        await store.put(first)
        await overrideTriage(store, first.threadId, { needsReply: true, urgency: 'now' }, () => NOW)
      },
    )
    expect(viaFlow).toEqual(loop)
    expect(loop.calls.every(([, user]) => !user.includes(`"${first.threadId}"`))).toBe(true)
  })

  it('shows the model nothing of an account Aielia may not read', async () => {
    const { account } = await world()
    const { loop, flow: viaFlow } = await both(() => undefined, { account: { ...account, aieliaMayRead: false } })
    expect(viaFlow.calls).toEqual([])
    expect(viaFlow).toEqual(loop)
  })

  it('finishes the batch under way when stopped and starts no more', async () => {
    let asked = 0
    const stopAfterOne = () => ++asked > 1
    const loop = await observe(runCatchUpLoop, () => undefined, { shouldStop: stopAfterOne })
    asked = 0
    const viaFlow = await observe(flowModule.runCatchUpFlow, () => undefined, { shouldStop: stopAfterOne })
    expect(loop.result).toMatchObject({ status: 'interrupted' })
    expect(loop.calls).toHaveLength(1)
    expect(viaFlow).toEqual(loop)
  })

  it('does the same over a window and with several calls at once', async () => {
    const { loop, flow: viaFlow } = await both(() => undefined, { since: '2026-01-10T00:00:00.000Z', concurrency: 4 })
    expect(viaFlow.result).toEqual(loop.result)
    expect([...viaFlow.calls].sort()).toEqual([...loop.calls].sort())
    expect(viaFlow.records).toEqual(loop.records)
    expect(viaFlow.progress.at(-1)).toEqual(loop.progress.at(-1))
  })

  it('fails, as the loop does, when a record cannot be written', async () => {
    for (const run of [runCatchUpLoop, flowModule.runCatchUpFlow]) {
      const { account, cache } = await world()
      const store = new InMemoryTriageStore()
      store.put = async () => {
        throw new Error('disk full')
      }
      await expect(run({ account, cache, store, model: sampleTriageModel(mailbox.categoryByThread), now: () => NOW })).rejects.toThrow('disk full')
    }
  })

  it('runs only when switched on', () => {
    expect(catchUpFlowEnabled({})).toBe(false)
    expect(catchUpFlowEnabled({ AIELIA_CATCHUP_FLOW: '1' })).toBe(true)
  })

  // email/ calls this module and must not be able to reach a model client through it
  it('passes on the runner only', () => {
    expect(Object.keys(flowModule)).toEqual(['runCatchUpFlow'])
  })
})
