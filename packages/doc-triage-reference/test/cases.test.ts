// @vitest-environment node
// The behaviour cases of the design (cases/*.json, the test kit's format), run against this app in process. The generated app and
// the framework exports will be run against the same files, and must observe the same.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMemorySettingsStore, type AppEvent, type Decision } from '@buildaharness/runtime'
import { assertCase, outcomesOf, parseCase, runCase, type CaseEnv, type CaseTarget } from '@buildaharness/runtime/testkit'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { DATA } from './helpers.js'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../cases')
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()

/** The app as a case drives it: actions by name, the pending decision answered by choice, the kept records read back from the data folder. */
function target(env: CaseEnv): CaseTarget {
  const app = createApp({ folder: env.root, backend: 'anthropic', capUsd: 1 }, { fs: env.fs, dataDir: DATA, settings: createMemorySettingsStore(), client: env.model })
  let pending: Decision | undefined

  async function finish(job: ReturnType<typeof app.session.start>): Promise<Awaited<typeof job.done>> {
    job.subscribe((e: AppEvent) => {
      if (e.kind === 'decision') pending = e.request
    })
    return job.done
  }

  return {
    async run(action, input) {
      const outcome = await finish(app.session.start(action, input))
      if (outcome.status !== 'done') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)
      if (action !== 'review') return {}
      const r = outcome.result as any
      return outcomesOf({
        written: r.written.map((v: { documentId: string }) => ({ id: v.documentId, record: v })),
        alreadyDone: r.alreadyDone,
        skipped: [...r.notJudged, ...r.skippedPaths.map((p: { path: string; reason: string }) => ({ id: p.path, reason: p.reason }))],
        unanswered: r.unanswered,
        failed: r.failed,
        notAsked: r.notAsked,
      })
    },
    async decide(choice) {
      if (!pending) throw new Error('nothing is waiting for a decision')
      const d = pending
      pending = undefined
      const outcome = await finish(app.session.resolve(d.id, { choice: choice as 'approve' | 'decline', fingerprint: d.fingerprint }))
      if (outcome.status === 'failed') return { move: outcome.retryable ? 'refused:changed' : 'refused' }
      if (outcome.status !== 'done') return { move: 'stopped' }
      const r = outcome.result as { declined?: boolean; moved?: string[]; failed?: { id: string; reason: string }[]; restored?: string[]; conflicts?: { id: string; reason: string }[] }
      if (r.declined) return { move: 'declined' }
      return {
        ...Object.fromEntries((r.moved ?? []).map((id) => [id, 'moved'])),
        ...Object.fromEntries((r.restored ?? []).map((id) => [id, 'restored'])),
        ...Object.fromEntries([...(r.failed ?? []), ...(r.conflicts ?? [])].map((f) => [f.id, f.reason])),
      }
    },
    async records() {
      const out: Record<string, unknown> = {}
      for (const name of await env.fs.readDir(`${DATA}/data`)) {
        const entry = JSON.parse((await env.fs.readTextFile(`${DATA}/data/${name}`)) ?? 'null') as { key?: string; value?: { record?: unknown } } | null
        if (entry?.key?.startsWith('judged:')) out[entry.key.slice('judged:'.length)] = entry.value?.record
      }
      return out
    },
  }
}

describe('the cases of the design', () => {
  it('has the cases the generator design asks for', () => {
    expect(files.length).toBeGreaterThanOrEqual(14)
  })

  it.each(files)('%s', async (file) => {
    const c = parseCase(readFileSync(join(dir, file), 'utf8'))
    const observed = await runCase(c, target)
    assertCase(c, observed)
    expect(observed.unmatched).toEqual([])
  })
})
