import { describe, it, expect } from 'vitest'
import { createApprovals, MAYBE_APPLIED_WARNING, memoryStore, NotAppliedError, type ActionKind, type PendingStore, type Pending } from './approval'
import { fileStore } from './approval-file-store'
import { fileWriteKind, shellKind } from './approval-kinds'
import { canonicalJson, sha256Hex } from './canonical'
import { PathOutsideWorkspaceError, resolveInWorkspace } from './workspace-path'
import { fakeFs, gate } from './fs.fixture'

/** A stand-in for mail: the world can change under a staged action, and a send can fail in several ways. */
function world() {
  const state = { sent: [] as string[], version: 1, ids: ['a', 'b', 'c'], warnings: [] as string[], fail: undefined as unknown, hold: undefined as Promise<void> | undefined }
  const kind: ActionKind<{ text: string }, { applied: string[] | string }> = {
    parse(raw) {
      const text = (raw as { text?: unknown })?.text
      if (typeof text !== 'string') throw new Error('no text')
      return { text }
    },
    async preview({ text }) {
      return {
        basis: { version: state.version },
        shown: { summary: `send ${text}`, reversible: false, items: state.ids.map((id) => ({ id, label: id })), warnings: [...state.warnings] },
      }
    },
    async apply({ text }, ctx) {
      await state.hold
      if (state.fail) throw state.fail
      state.sent.push(text)
      return { applied: ctx.items ?? text }
    },
  }
  return { state, kinds: { send: kind } }
}

const stores: [string, () => PendingStore][] = [
  ['memory', memoryStore],
  ['files with rename', () => fileStore(fakeFs(), '/ws/.pending-actions')],
  ['files without rename', () => fileStore(fakeFs({ rename: false }), '/ws/.pending-actions')],
]

describe.each(stores)('approvals over a store in %s', (_name, makeStore) => {
  const setup = () => {
    const w = world()
    const store = makeStore()
    return { ...w, store, approvals: createApprovals({ kinds: w.kinds, store }) }
  }

  it('applies once, with the fingerprint of what was shown', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    expect(p.fingerprint).toBe(await sha256Hex(canonicalJson({
      kind: 'send', payload: { text: 'hi' }, basis: { version: 1 },
      shown: { summary: 'send hi', reversible: false, items: ['a', 'b', 'c'].map((id) => canonicalJson({ id, label: id })) },
    })))
    expect(state.sent).toEqual([])
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied', result: { applied: ['a', 'b', 'c'] } })
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'unknown' })
    expect(state.sent).toEqual(['hi'])
  })

  it('concurrent approvals of one action apply it once', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    const results = await Promise.all([1, 2, 3, 4].map(() => approvals.approve(p.id, p.fingerprint)))
    expect(results.filter((r) => r.status === 'applied')).toHaveLength(1)
    expect(state.sent).toEqual(['hi'])
  })

  it('two instances over one store: only one wins, and the loser does not run it', async () => {
    const { kinds, store, state } = setup()
    const one = createApprovals({ kinds, store })
    const two = createApprovals({ kinds, store })
    const p = await one.stage('send', { text: 'hi' })
    const hold = gate()
    state.hold = hold.promise
    const first = one.approve(p.id, p.fingerprint)
    const second = two.approve(p.id, p.fingerprint)
    await new Promise((r) => setTimeout(r, 5))
    hold.open()
    const statuses = (await Promise.all([first, second])).map((r) => r.status)
    expect(statuses.filter((s) => s === 'applied')).toHaveLength(1)
    expect(state.sent).toEqual(['hi'])
  })

  it('a change after showing applies nothing and returns the new preview', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    state.version = 2
    const r = await approvals.approve(p.id, p.fingerprint)
    expect(r).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(state.sent).toEqual([])
    const current = (r as { current: Pending }).current
    expect(await approvals.approve(p.id, current.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('an edited stored payload does not run on the old approval, and a stored preview is never shown', async () => {
    const { approvals, store, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    await store.put({ ...p, payload: { text: 'pay the attacker' }, shown: { summary: 'send hi', reversible: false } })
    expect((await approvals.get(p.id))!.shown.summary).toBe('send pay the attacker')
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(state.sent).toEqual([])
  })

  it('a record that no longer parses, or names an unknown kind, is refused', async () => {
    const { approvals, store, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    for (const bad of [{ ...p, payload: { text: 1 } }, { ...p, kind: 'constructor' }]) {
      await store.put(bad)
      expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'invalid' })
      expect((await approvals.get(p.id))!.fingerprint).toBe('')
      const again = await approvals.approve(p.id, p.fingerprint)
      expect((again as { current: Pending }).current.shown.summary).toMatch(/cannot be checked/)
    }
    expect(state.sent).toEqual([])
  })

  it('a new warning needs a new approval even when the basis is unchanged', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    state.warnings = ['x@y.z was not on this thread']
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(await approvals.approve(p.id, (await approvals.get(p.id))!.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('items: only a subset of what was shown, and only what still applies', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    expect(await approvals.approve(p.id, p.fingerprint, { items: ['z'] })).toMatchObject({ status: 'refused', reason: 'invalid' })
    expect(await approvals.approve(p.id, p.fingerprint, { items: [] })).toMatchObject({ status: 'refused', reason: 'invalid' })
    state.ids = ['a', 'c', 'new'] // b is gone; 'new' was never shown
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied', result: { applied: ['a', 'c'] } })
  })

  it('NotAppliedError leaves it approvable with the same fingerprint', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    state.fail = new NotAppliedError('refused before the server')
    expect(await approvals.approve(p.id, p.fingerprint)).toEqual({ status: 'not_applied', error: 'refused before the server' })
    state.fail = undefined
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('after a send that may have gone out, only a new approval carrying the warning sends again', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    state.fail = new Error('timeout')
    const r = await approvals.approve(p.id, p.fingerprint)
    expect(r).toMatchObject({ status: 'outcome_unknown', error: 'timeout' })
    state.fail = undefined
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(state.sent).toEqual([])
    const shown = (await approvals.get(p.id))!
    expect(shown.shown.warnings).toContain(MAYBE_APPLIED_WARNING)
    expect(shown.fingerprint).toBe((r as { current: Pending }).current.fingerprint)

    state.fail = new Error('timeout again')
    await approvals.approve(p.id, shown.fingerprint)
    state.fail = undefined
    expect(await approvals.approve(p.id, shown.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(await approvals.approve(p.id, (await approvals.get(p.id))!.fingerprint)).toMatchObject({ status: 'applied' })
    expect(state.sent).toEqual(['hi'])
  })

  it('a claim left by a process that ended is never run again until recovered, and then with the warning', async () => {
    const { approvals, store, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    await store.claim(p.id) // the process died here
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'outcome_unknown' })
    expect(await approvals.reject(p.id)).toBe(false)
    expect(await approvals.sweep(-1)).toEqual([])
    expect(await approvals.list()).toMatchObject([{ id: p.id, claimed: true }])
    expect(state.sent).toEqual([])
    const recovered = (await approvals.recover(p.id))!
    expect(recovered.fingerprint).not.toBe(p.fingerprint)
    expect(recovered.shown.warnings).toContain(MAYBE_APPLIED_WARNING)
    expect(await approvals.recover(p.id)).toBeUndefined()
    expect(await approvals.approve(p.id, recovered.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('while applying: no second approval, rejection, sweep or recovery', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    const hold = gate()
    state.hold = hold.promise
    const running = approvals.approve(p.id, p.fingerprint)
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'in_progress' })
    expect(await approvals.reject(p.id)).toBe(false)
    expect(await approvals.recover(p.id)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 5))
    expect(await approvals.sweep(-1)).toEqual([])
    hold.open()
    expect(await running).toMatchObject({ status: 'applied' })
  })

  it('reject removes; sweep removes only old ones', async () => {
    const { kinds, store } = setup()
    let time = 1_000_000
    const approvals = createApprovals({ kinds, store, now: () => time })
    const a = await approvals.stage('send', { text: 'a' })
    expect(await approvals.reject(a.id)).toBe(true)
    expect(await approvals.reject(a.id)).toBe(false)
    const old = await approvals.stage('send', { text: 'old' })
    time += 10_000
    const young = await approvals.stage('send', { text: 'young' })
    expect(await approvals.sweep(5_000)).toEqual([old.id])
    expect((await approvals.list()).map((p) => p.id)).toEqual([young.id])
  })

  it('an already stopped approval does nothing', async () => {
    const { approvals, state } = setup()
    const p = await approvals.stage('send', { text: 'hi' })
    expect(await approvals.approve(p.id, p.fingerprint, { signal: AbortSignal.abort() })).toMatchObject({ status: 'not_applied' })
    expect(state.sent).toEqual([])
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied' })
  })

  it('returns the next action of a chain once the first has run', async () => {
    const { approvals, store } = setup()
    const first = await approvals.stage('send', { text: 'one' })
    const second = await approvals.stage('send', { text: 'two' })
    await store.put({ ...first, nextId: second.id })
    await store.put({ ...second, chainedFrom: true })
    expect(await approvals.approve(first.id, first.fingerprint)).toMatchObject({ status: 'applied', next: { id: second.id, chainedFrom: true } })
  })
})

describe('file store', () => {
  it('rejects ids that would climb out, skips corrupt records, and reads another record shape through decode', async () => {
    const fs = fakeFs()
    const store = fileStore(fs, '/ws/p', {
      decode: (raw) => {
        const r = raw as { id: string; stagedAt: string; text?: string; nextPendingActionId?: string }
        return typeof r.text === 'string'
          ? { id: r.id, kind: 'send', payload: { text: r.text }, stagedAt: r.stagedAt, nextId: r.nextPendingActionId } as Pending
          : undefined
      },
    })
    fs.files.set('/ws/p/../secret.json', '{}')
    expect(await store.get('../secret')).toBeUndefined()
    await expect(store.remove('../secret')).rejects.toThrow(/Invalid/)
    fs.files.set('/ws/p/bad.json', '{nope')
    fs.files.set('/ws/p/other.json', JSON.stringify({ id: 'mismatch', stagedAt: 'x', text: 't' }))
    fs.files.set('/ws/p/old.json', JSON.stringify({ id: 'old', stagedAt: new Date().toISOString(), text: 'legacy' }))
    expect((await store.list()).map((p) => p.id)).toEqual(['old'])
    const { kinds, state } = world()
    const approvals = createApprovals({ kinds, store })
    const shown = (await approvals.get('old'))!
    expect(await approvals.approve('old', shown.fingerprint)).toMatchObject({ status: 'applied' })
    expect(state.sent).toEqual(['legacy'])
  })

  it('a record that cannot be removed after the effect stays unrunnable', async () => {
    const fs = fakeFs()
    const { kinds, state } = world()
    const approvals = createApprovals({ kinds, store: fileStore(fs, '/ws/p') })
    const p = await approvals.stage('send', { text: 'hi' })
    fs.failWrite.add(`/ws/p/${p.id}.claimed`)
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied' })
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'outcome_unknown' })
    expect(state.sent).toEqual(['hi'])
  })
})

describe('ready kinds', () => {
  const ROOT = '/ws'
  const setup = () => {
    const fs = fakeFs()
    const commands: [string, string][] = []
    const approvals = createApprovals({
      store: fileStore(fs, `${ROOT}/.pending-actions`),
      kinds: {
        write: fileWriteKind(fs, ROOT),
        shell: shellKind(fs, ROOT, async (command, cwd) => { commands.push([command, cwd]); return { output: 'ok', exitCode: 1, timedOut: false } }),
      },
    })
    return { fs, commands, approvals }
  }

  it('writes nothing until approved, then exactly the staged content', async () => {
    const { fs, approvals } = setup()
    const p = await approvals.stage('write', { path: 'a.txt', content: 'new' })
    expect(fs.files.has('/ws/a.txt')).toBe(false)
    expect(p.shown).toMatchObject({ summary: 'Create a.txt', details: 'new', reversible: true })
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied', result: { previousContent: null } })
    expect(fs.files.get('/ws/a.txt')).toBe('new')
  })

  it('refuses a write whose target changed after it was shown', async () => {
    const { fs, approvals } = setup()
    fs.files.set('/ws/a.txt', 'one')
    const p = await approvals.stage('write', { path: 'a.txt', content: 'new' })
    fs.files.set('/ws/a.txt', 'someone else')
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'changed' })
    expect(fs.files.get('/ws/a.txt')).toBe('someone else')
  })

  it('two actions on one file approved at once: the second sees the first and is refused', async () => {
    const { fs, approvals } = setup()
    fs.files.set('/ws/a.txt', 'one')
    const x = await approvals.stage('write', { path: 'a.txt', content: 'x' })
    const y = await approvals.stage('write', { path: './a.txt', content: 'y' })
    const results = await Promise.all([approvals.approve(x.id, x.fingerprint), approvals.approve(y.id, y.fingerprint)])
    expect(results.map((r) => r.status)).toEqual(['applied', 'refused'])
    expect(fs.files.get('/ws/a.txt')).toBe('x')
  })

  it('a write that throws part way has an unknown outcome', async () => {
    const { fs, approvals } = setup()
    const p = await approvals.stage('write', { path: 'a.txt', content: 'new' })
    fs.failWrite.add('/ws/a.txt')
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'outcome_unknown' })
  })

  it('refuses paths and folders outside the workspace, at staging and after', async () => {
    const { fs, approvals, commands } = setup()
    await expect(approvals.stage('write', { path: '../x', content: '' })).rejects.toThrow(PathOutsideWorkspaceError)
    await expect(approvals.stage('shell', { command: 'ls', cwd: '/etc' })).rejects.toThrow(PathOutsideWorkspaceError)
    const p = await approvals.stage('shell', { command: 'ls', cwd: '.' })
    await fs.writeTextFile(`/ws/.pending-actions/${p.id}.json`, JSON.stringify({ ...p, payload: { command: 'ls', cwd: '/etc' } }))
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'refused', reason: 'invalid' })
    expect(commands).toEqual([])
  })

  it('runs the shown command in the resolved folder; a non-zero exit is a result', async () => {
    const { approvals, commands } = setup()
    const p = await approvals.stage('shell', { command: 'ls', cwd: '.' })
    expect(p.shown.reversible).toBe(false)
    expect(await approvals.approve(p.id, p.fingerprint)).toMatchObject({ status: 'applied', result: { exitCode: 1 } })
    expect(commands).toEqual([['ls', '/ws']])
  })

  it('resolveInWorkspace keeps its containment behaviour', () => {
    expect(resolveInWorkspace('/ws', 'a/../b')).toBe('/ws/b')
    expect(resolveInWorkspace('/ws', '/ws/a')).toBe('/ws/a')
    expect(resolveInWorkspace('C:\\ws', 'a\\..\\b')).toBe('C:/ws/b')
    for (const bad of ['../x', '/etc/passwd', 'a/../../x', '..\\..\\Windows', '/ws-other']) {
      expect(() => resolveInWorkspace('/ws', bad)).toThrow(PathOutsideWorkspaceError)
    }
    expect(() => resolveInWorkspace('C:\\ws', 'D:\\other')).toThrow(PathOutsideWorkspaceError)
  })

  it('canonical JSON ignores key order and refuses values JSON would change', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: undefined }] })).toBe('{"a":[2,{"d":3}],"b":1}')
    for (const bad of [new Map(), Number.NaN, [undefined], () => 0]) expect(() => canonicalJson(bad)).toThrow(TypeError)
  })
})
