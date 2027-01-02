// @vitest-environment node
// The design reader (src/reader.ts). It must behave as the generated app does (the same case files, judged by the same rules), and it
// must refuse everything it has no fixed code for: a shared design is written by a stranger.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Decision } from '@buildaharness/runtime'
import { checkCase, outcomesOf, parseCase, runCase, type CaseEnv, type CaseTarget } from '@buildaharness/runtime/testkit'
import { describe, expect, it } from 'vitest'
import { loadCatalogue } from '../src/index.js'
import { ReaderError, checkForReader, readDesign } from '../src/reader.js'
import { REPO } from './support.js'

const catalogue = loadCatalogue()
const AT = (p: string): string => join(REPO, p)
const json = async (p: string): Promise<any> => JSON.parse(await readFile(AT(p), 'utf8'))

const APPS = [
  { design: 'packages/doc-triage-reference/design/doc-triage.app.json', cases: 'packages/doc-triage-reference/cases' },
  { design: 'packages/app-generator/examples/notes/design/note-check.app.json', cases: 'packages/app-generator/examples/notes/cases' },
  { design: 'packages/app-generator/examples/support-triage/design/support-triage.app.json', cases: 'packages/app-generator/examples/support-triage/cases' },
  { design: 'packages/app-generator/test/fixtures/meeting-digest/meeting-digest.app.json', cases: 'packages/app-generator/test/fixtures/meeting-digest/cases' },
]

/** The app as a behaviour case drives it, the same way the generated `case-target.ts` does. */
function targetOf(design: any): (env: CaseEnv) => CaseTarget {
  return (env) => {
    const folders = Object.fromEntries(Object.keys(design.ports).map((name) => [name, env.root]))
    const app = readDesign(design, catalogue, { fs: env.fs, folders, dataDir: '/data', client: async () => env.model })
    let pending: Decision | undefined
    let decided = ''
    const finish = (job: ReturnType<typeof app.session.start>) => {
      job.subscribe((e) => {
        if (e.kind === 'decision') pending = e.request
      })
      return job.done
    }
    return {
      async run(action, input) {
        const outcome = await finish(app.session.start(action, input))
        if (outcome.status !== 'done') throw new Error(`${action} did not finish: ${JSON.stringify(outcome)}`)
        decided = design.actions[action]?.decision ?? decided
        const r = outcome.result as Record<string, any>
        const roles = app.roles(action)
        const judged = Object.values(roles).find((x) => x.role === 'judge.written')
        if (!judged) return {}
        const idField = design.judgements[judged.judgement!].id_field
        const of = (role: string): any[] => Object.entries(roles).filter(([, x]) => x.role === role).flatMap(([k]) => r[k] ?? [])
        return outcomesOf({
          written: of('judge.written').map((v) => ({ id: v[idField], record: v })),
          alreadyDone: of('judge.alreadyDone'),
          skipped: [...of('judge.skipped'), ...of('listSkipped').map((p) => ({ id: p.path, reason: p.reason }))],
          unanswered: of('judge.unanswered'),
          failed: of('judge.failed'),
          notAsked: of('judge.notAsked'),
        })
      },
      async decide(choice) {
        if (!pending) throw new Error('nothing is waiting for a decision')
        const d = pending
        pending = undefined
        const outcome = await finish(app.session.resolve(d.id, { choice: choice as 'approve' | 'decline', fingerprint: d.fingerprint }))
        if (outcome.status === 'failed') return { [decided]: outcome.retryable ? 'refused:changed' : 'refused' }
        if (outcome.status !== 'done') return { [decided]: 'stopped' }
        const r = outcome.result as any
        if (r.declined) return { [decided]: 'declined' }
        return {
          ...Object.fromEntries((r.moved ?? []).map((id: string) => [id, 'moved'])),
          ...Object.fromEntries((r.restored ?? []).map((id: string) => [id, 'restored'])),
          ...Object.fromEntries([...(r.failed ?? []), ...(r.conflicts ?? [])].map((f: any) => [f.id, f.reason])),
        }
      },
      records: () => app.records(),
    }
  }
}

describe.each(APPS)('the reader runs $design as the generated app does', ({ design, cases }) => {
  it('passes every case of the design', async () => {
    const d = await json(design)
    const files = (await readdir(AT(cases))).filter((f) => f.endsWith('.json')).sort()
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const c = parseCase(await readFile(join(AT(cases), file), 'utf8'))
      const observed = await runCase(c, targetOf(d))
      expect(checkCase(c.expect, observed), file).toEqual([])
      expect(observed.unmatched, file).toEqual([])
    }
  })
})

describe('what the reader refuses', () => {
  const base = (): Promise<any> => json(APPS[0]!.design)
  const refused = async (change: (d: any) => void, path: RegExp): Promise<void> => {
    const d = await base()
    change(d)
    let error: unknown
    try {
      checkForReader(d, catalogue)
    } catch (e) {
      error = e
    }
    expect(error, String(path)).toBeInstanceOf(ReaderError)
    expect((error as ReaderError).issues.map((i) => i.path).join(' ')).toMatch(path)
  }

  it('accepts the sample as it is', async () => {
    await expect(base().then((d) => checkForReader(d, catalogue).identity.id)).resolves.toBe('doc-triage')
  })

  it.each<[string, (d: any) => void, RegExp]>([
    ['hand-written steps', (d) => (d.app_steps = {}), /app_steps/],
    ['hand-written actions', (d) => (d.custom_actions = { x: { description: 'x', stop: 'soft', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } }), /custom_actions/],
    ['a chat', (d) => (d.chat_app = {}), /chat_app|design/],
    ['a section it does not know', (d) => (d.extra = 1), /extra|design/],
    ['removing the notice about untrusted text', (d) => (d.judgements.needs_action.own_untrusted_notice = true), /own_untrusted_notice/],
    ['another provider only', (d) => (d.model.backends = ['anthropic']), /model\.backend/],
    ['a second secret', (d) => (d.settings.password = { type: 'string', secret: true, env: 'X_PASSWORD', help: 'x' }), /settings\.password/],
    ['a move without approval', (d) => (d.decisions.move.needs = 'nothing'), /decisions\.move/],
    ['a move out of the folder', (d) => (d.decisions.move.plan.to = '../{id}'), /plan\.to/],
    ['a step that is not on the list', (d) => (d.actions.list.flow.nodes[1].node_id = 'parts.file_move'), /flow|node/],
    ['a node of code', (d) => (d.actions.list.flow.nodes[1] = { id: 'list', type: 'tool_invoke', fn_ref: 'os.system' }), /flow|node/],
    ['a circle', (d) => d.actions.list.flow.edges.push({ type: 'direct', from: 'list', to: 'start' }), /flow/],
    ['very large prompts', (d) => (d.judgements.needs_action.system = 'x'.repeat(9_000)), /system/],
    ['a very large design', (d) => (d.identity.name = 'x'.repeat(70_000)), /design/],
    ['a very large answer', (d) => (d.judgements.needs_action.max_tokens = 100_000), /max_tokens/],
  ])('%s', async (_name, change, path) => {
    await refused(change, path)
  })

  it('a key that every object has, wherever it is', async () => {
    const text = (await readFile(AT(APPS[0]!.design), 'utf8')).replace('"records": {', '"records": { "__proto__": { "persist": true },')
    expect(() => checkForReader(JSON.parse(text), catalogue)).toThrow(/__proto__/)
    await refused((d) => (d.judgements.needs_action.entry.properties.constructor = { type: 'string' }), /constructor/)
  })

  it('does not read a caller’s object twice, so a value cannot change after the check', async () => {
    const d = await base()
    let reads = 0
    const system = d.judgements.needs_action.system
    Object.defineProperty(d.judgements.needs_action, 'system', { enumerable: true, get: () => (reads++ ? 'something else' : system) })
    expect((checkForReader(d, catalogue).judgements as any).needs_action.system).toBe(system)
    expect(reads).toBe(1)
  })

  it('changes nothing on random damage: it refuses or it builds, and never throws anything else', async () => {
    const original = await base()
    const junk = [null, 0, -1, 1e12, '', 'x', '../..', '__proto__', [], {}, true, { type: 'object' }]
    let seed = 7
    const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 5000; i++) {
      const d = structuredClone(original)
      let at: any = d
      for (;;) {
        const keys = Object.keys(at)
        const key = keys[next(keys.length)]!
        if (at[key] !== null && typeof at[key] === 'object' && Object.keys(at[key]).length && next(3)) {
          at = at[key]
          continue
        }
        at[key] = junk[next(junk.length)]
        break
      }
      try {
        readDesign(d, catalogue, { fs: { stat: async () => undefined, rename: async () => {} } as never, folders: { docs: '/docs' }, dataDir: '/data' })
      } catch (e) {
        expect(e, `damage ${i}: ${String(e)}`).toBeInstanceOf(ReaderError)
      }
    }
  })
})
