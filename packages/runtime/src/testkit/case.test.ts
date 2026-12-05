import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { judgeBatch, memoryRecordStore, type JudgeSpec } from '../parts/judge-batch'
import { wrapUntrusted } from '../parts/untrusted'
import { assertCase, checkCase, outcomesOf, parseCase, runCase, type AppCase, type CaseEnv, type CaseTarget } from './case'

const Entry = z.object({ id: z.string(), needsAction: z.boolean() })
interface Doc { id: string; text: string }
const spec: JudgeSpec<Doc, z.infer<typeof Entry>, { needsAction: boolean }> = {
  id: (d) => d.id,
  basis: (d) => d.text,
  render: async (d) => (d.text.length > 20 ? { skip: 'too large' } : { text: `${d.id}: ${wrapUntrusted(d.text)}` }),
  system: 'You review documents.',
  listKey: 'judged',
  entry: Entry,
  entryId: (e) => e.id,
  toRecord: (e) => ({ needsAction: e.needsAction }),
}

/** A small app: review every file, then move the ones needing action when told yes. */
function app({ fs, root, model }: CaseEnv): CaseTarget {
  const store = memoryRecordStore<{ needsAction: boolean }>()
  const seen: Record<string, unknown> = {}
  return {
    async run() {
      const docs: Doc[] = []
      for (const id of await fs.readDir(root)) docs.push({ id, text: (await fs.readTextFile(`${root}/${id}`))! })
      const result = await judgeBatch(docs, spec, {
        ask: (system, user) => model.callChatSync([{ role: 'system', content: system }, { role: 'user', content: user }], { temperature: 0 }),
        store,
      })
      for (const { id, record } of result.written) seen[id] = record
      return outcomesOf(result)
    },
    async decide(choice) {
      if (choice !== 'approve') return
      await fs.rename!(`${root}/a.txt`, `${root}/done-a.txt`)
      return { 'a.txt': 'moved' }
    },
    records: async () => seen,
  }
}

const base = {
  case_version: '0.1',
  name: 'review, then move',
  files: { 'a.txt': 'pay by friday', 'big.txt': 'x'.repeat(30) },
  model: [{ when: { system: 'review', user: 'a.txt' }, reply: { json: { judged: [{ id: 'a.txt', needsAction: true }] } } }],
  steps: [{ run: 'review' }, { run: 'review' }, { decide: 'approve' }],
  expect: {
    calls: [{ temperature: 0 }],
    records: { 'a.txt': { needsAction: true } },
    outcomes: [
      { 'a.txt': 'written', 'big.txt': 'skipped:too large' },
      { 'a.txt': 'alreadyDone', 'big.txt': 'skipped:too large' },
      { 'a.txt': 'moved' },
    ],
    files: { 'done-a.txt': 'pay by friday', 'big.txt': 'x'.repeat(30) },
  },
}

describe('app cases', () => {
  it('runs a case read from JSON and finds no difference', async () => {
    const c = parseCase(JSON.stringify(base))
    const observed = await runCase(c, app)
    assertCase(c, observed)
    expect(observed.calls[0]!.user).toContain('a.txt: <untrusted_external_content>')
    // a second observation compares equal to the first, as an export's would
    expect(checkCase(observed, await runCase(c, app))).toEqual([])
  })

  it('names every difference', async () => {
    const c = parseCase(base)
    const observed = await runCase(c, app)
    const wrong: AppCase = { ...c, expect: { calls: [], records: {}, outcomes: [{}], files: { 'a.txt': 'pay by friday' } } }
    const found = checkCase(wrong.expect, observed).join('\n')
    expect(found).toContain('calls: expected 0, got 1')
    expect(found).toContain('records[a.txt]: not expected')
    expect(found).toContain('outcomes: expected 1 steps, got 3')
    expect(found).toContain('files[a.txt]: missing')
    expect(() => assertCase(wrong, observed)).toThrow('review, then move')
  })

  it('fails on a call no rule answered, although the batch survived it', async () => {
    const c = parseCase({ ...base, model: [], steps: [{ run: 'review' }], expect: {} })
    const observed = await runCase(c, app)
    expect(observed.outcomes[0]!['a.txt']).toBe('failed')
    expect(() => assertCase(c, observed)).toThrow('no rule answered')
  })

  it('changes the folder between steps', async () => {
    const c = parseCase({ ...base, steps: [{ write: { 'sub/new.txt': 'n' }, remove: ['big.txt'] }], expect: { files: { 'a.txt': 'pay by friday', 'sub/new.txt': 'n' } } })
    assertCase(c, await runCase(c, () => ({ run: async () => {} })))
  })

  it('checks the tool results the model was given', () => {
    const observed = { calls: [], records: {}, outcomes: [], files: {}, toolResults: ['<untrusted>buy milk</untrusted>', 'listing'] }
    expect(checkCase({ toolResults: ['buy milk', 'listing'] }, observed)).toEqual([])
    expect(checkCase({ toolResults: ['eggs'] }, observed)).toEqual(['toolResults: no tool result the model was given holds "eggs"'])
    expect(checkCase({ toolResults: ['x'] }, { ...observed, toolResults: undefined })).toHaveLength(1)
    expect(parseCase({ ...base, expect: { toolResults: ['x'] } }).expect.toolResults).toEqual(['x'])
  })

  it('reads a replies entry that names a prompt, and refuses one with unknown keys', async () => {
    const c = parseCase({
      ...base,
      files: { 'a.txt': 'pay' },
      model: [{ when: { system: 'review' }, replies: [{ when: { user: 'other.txt' }, reply: { fail: 'wrong entry' } }, { when: { user: 'a.txt' }, reply: { json: { judged: [{ id: 'a.txt', needsAction: true }] } } }] }],
      steps: [{ run: 'review' }],
      expect: { records: { 'a.txt': { needsAction: true } } },
    })
    assertCase(c, await runCase(c, app))
    expect(() => parseCase({ ...base, model: [{ replies: [{ when: { user: 'a', tool: 'x' }, reply: 'r' }] }] })).toThrow('model.0')
  })

  it('refuses unknown keys and paths that leave the folder', () => {
    expect(() => parseCase({ ...base, expects: {} })).toThrow('case:')
    expect(() => parseCase({ ...base, files: { '../x': '' } })).toThrow('files')
    expect(() => parseCase({ ...base, model: [{ when: { users: 'a' }, reply: '' }] })).toThrow('model.0')
  })

  it('seeds the target, expects a step to fail, and compares the keys of the texts it names', async () => {
    const seen: string[] = []
    const target = (env: CaseEnv): CaseTarget => {
      const state: Record<string, string> = {}
      for (const t of env.seed?.texts ?? []) state[t.id] = t.markdown
      return {
        async run(action) {
          if (action === 'boom') throw new Error('did not finish')
          seen.push(action)
          return { ok: 'yes' }
        },
        async texts() {
          return state
        },
      }
    }
    const c = parseCase({
      ...base,
      seed: { texts: [{ id: 'a-1', title: 'T', markdown: 'hello' }] },
      steps: [{ run: 'boom', fails: true }, { run: 'fine' }],
      expect: { outcomes: [{ failed: 'true' }, { ok: 'yes' }], texts: { 'a-1': 'hello' } },
    })
    assertCase(c, await runCase(c, target))
    expect(seen).toEqual(['fine'])
    // only the named keys are compared; a wrong value, a missing key and a step that did not fail are all reported
    expect(checkCase({ texts: { 'a-1': 'bye' } }, { ...(await runCase(c, target)) })).toEqual(['texts[a-1]: expected "bye", got "hello"'])
    expect(checkCase({ texts: { 'a-2': 'x' } }, { ...(await runCase(c, target)) })).toEqual(['texts[a-2]: missing, expected "x"'])
    await expect(runCase(parseCase({ ...base, steps: [{ run: 'fine', fails: true }], expect: {} }), target)).rejects.toThrow('expected to fail')
    expect(() => parseCase({ ...base, seed: { texts: [{ id: 'a' }] } })).toThrow('seed')
  })
})
