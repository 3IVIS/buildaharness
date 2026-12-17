// @vitest-environment node
// The same app over the real file system, where links, odd names and a file swapped under the app can happen.
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileSettingsStore, nodeFsBackend } from '@buildaharness/app-node'
import { scriptedModel } from '@buildaharness/runtime/testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { judgesEverything } from './helpers.js'

describe.skipIf(process.platform === 'win32')('on a real folder', () => {
  let dir: string
  let root: string
  let outside: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'doc-triage-'))
    root = join(dir, 'folder')
    outside = join(dir, 'outside')
    await mkdir(root)
    await mkdir(outside)
    await writeFile(join(outside, 'secret.txt'), 'SECRET-CONTENT pay me')
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const open = (model = scriptedModel(judgesEverything())) => ({
    model,
    app: createApp({ folder: root, backend: 'anthropic', capUsd: 1 }, { fs: nodeFsBackend({ privateRoots: [join(dir, 'data')] }), dataDir: join(dir, 'data'), settings: fileSettingsStore(join(dir, 'data', 'settings.json')), client: model }),
  })
  const run = async (app: ReturnType<typeof open>['app'], action: string, input?: unknown) => {
    const job = app.session.start(action, input)
    const decisions: any[] = []
    job.subscribe((e) => e.kind === 'decision' && decisions.push(e.request))
    const outcome = await job.done
    return { outcome, decisions, result: outcome.status === 'done' ? (outcome.result as any) : undefined }
  }

  it('never follows a link out of the folder, to a file or a folder, nor reads through one', async () => {
    await writeFile(join(root, 'a.txt'), 'Please pay.')
    await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'))
    await symlink(outside, join(root, 'leakdir'))
    await symlink(root, join(root, 'loop'))
    await symlink(join(dir, 'nowhere'), join(root, 'dangling.txt'))
    const { app, model } = open()
    const r = (await run(app, 'review')).result
    expect(r.written.map((v: { documentId: string }) => v.documentId)).toEqual(['a.txt'])
    expect(r.skippedPaths.map((p: { path: string }) => p.path).sort()).toEqual(['dangling.txt', 'leak.txt', 'leakdir', 'loop'])
    expect(model.calls.map((c) => c.user).join()).not.toContain('SECRET-CONTENT')
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('SECRET-CONTENT pay me')
  })

  it('judges and moves files whose names have newlines, escape sequences and reordering marks, and shows them as text', async () => {
    const odd = 'line\nbreak.txt'
    const esc = 'red\u001b[31m.txt'
    const rlo = 'name‮gpj.txt'
    for (const name of [odd, esc, rlo, 'plain.txt']) await writeFile(join(root, name), 'Please pay this.')
    const { app, model } = open()
    const r = (await run(app, 'review')).result
    expect(r.written).toHaveLength(4)
    // the model saw every name escaped
    const sent = model.calls.map((c) => c.user).join('\n')
    expect(sent).not.toMatch(/[\u001b‮]/)
    // only the plain name is planned; the others are named, escaped, as not planned
    const planned = await run(app, 'move')
    expect(planned.result.count).toBe(1)
    expect(planned.result.notPlanned).toHaveLength(3)
    expect(planned.decisions[0].items.map((i: { label: string }) => i.label)).toEqual(['plain.txt -> needs-action/plain.txt'])
    const answer = app.session.resolve(planned.decisions[0].id, { choice: 'approve', fingerprint: planned.decisions[0].fingerprint })
    expect((await answer.done).status).toBe('done')
    expect((await readdir(root)).sort()).toEqual([esc, odd, rlo, 'needs-action'].sort())
  })

  it('refuses a move when a file was swapped for a link to somewhere else after it was shown', async () => {
    await writeFile(join(root, 'a.txt'), 'Please pay this.')
    const { app } = open()
    await run(app, 'review')
    const { decisions } = await run(app, 'move')
    await rm(join(root, 'a.txt'))
    await symlink(join(outside, 'secret.txt'), join(root, 'a.txt'))
    const answer = app.session.resolve(decisions[0].id, { choice: 'approve', fingerprint: decisions[0].fingerprint })
    expect((await answer.done).status).toBe('failed')
    expect((await lstat(join(root, 'a.txt'))).isSymbolicLink()).toBe(true)
    expect(await readdir(root)).not.toContain('needs-action')
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('SECRET-CONTENT pay me')
  })

  it('keeps its own records outside the folder, and judges again after a restart only what changed', async () => {
    await writeFile(join(root, 'a.txt'), 'one')
    await writeFile(join(root, 'b.txt'), 'two')
    await run(open().app, 'review')
    expect(await readdir(root)).toEqual(['a.txt', 'b.txt'])
    await writeFile(join(root, 'b.txt'), 'two, edited')
    const second = open()
    const r = (await run(second.app, 'review')).result
    expect(r.alreadyDone).toEqual(['a.txt'])
    expect(r.written.map((v: { documentId: string }) => v.documentId)).toEqual(['b.txt'])
  })

  it('keeps the spending total over a restart', async () => {
    await writeFile(join(root, 'a.txt'), 'one')
    const priced = scriptedModel(async (call) => ({ ...((await judgesEverything()(call)) as { json: unknown }), usage: { inputTokens: 1_000_000, outputTokens: 0 } }))
    const first = open(priced)
    await run(first.app, 'review')
    const spent = (await first.app.model()).meter.spentUsd()
    expect(spent).toBeGreaterThan(0)
    // the total is saved a moment after the call returns (the meter's record is not awaited by the client), so the "restart" waits for it
    await vi.waitFor(async () => expect((await open().app.model()).meter.spentUsd()).toBe(spent), { timeout: 5000 })
  })
})
