// The page's checks, with the box taken to be hostile: it asks for whatever it likes.
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ILLMClient } from '@buildaharness/runtime'
import { openIdbFsBackend } from '@buildaharness/runtime/browser'
import { createGuard, LIMITS, REPORT_MARKER } from './guard'
import { openBox } from './host'
import type { FromBox, ToBox } from './protocol'

const move = (from: string, to: string) => ({ from: `/docs/${from}`, to: `/docs/${to}` })

async function setUp() {
  const fs = await openIdbFsBackend({ factory: null })
  await fs.mkdir('/docs')
  await fs.writeTextFile('/docs/mine.txt', 'mine')
  await fs.writeTextFile('/docs/other.txt', 'other')
  await fs.writeTextFile('/secret.txt', 'secret')
  const callChatSync = vi.fn(async (..._args: unknown[]) => 'answer')
  const rules = () => ({ fs, folders: ['/docs'], dataDir: '/data', reports: ['/docs/report.md'], client: async () => ({ callChatSync }) as unknown as ILLMClient })
  return { fs, rules, guard: createGuard(rules), callChatSync }
}

describe('what the page lets the box do', () => {
  it('keeps it inside the app’s two folders', async () => {
    const { guard } = await setUp()
    for (const path of ['/secret.txt', '/docs/../secret.txt', '/docs/./mine.txt', 'docs/mine.txt', '/docsx/a', '/docs//mine.txt', '/docs/a\\b', '/docs/a\0b', `/docs/${'a'.repeat(LIMITS.pathChars)}`, 7, undefined]) {
      await expect(guard.call('fs.readTextFile', [path]), String(path)).rejects.toThrow(/page refused/)
    }
    await expect(guard.call('fs.readTextFile', ['/docs/mine.txt'])).resolves.toBe('mine')
  })

  it('never overwrites or removes a file the person added', async () => {
    const { guard, fs } = await setUp()
    guard.open({ model: true })
    await expect(guard.call('fs.writeTextFile', ['/docs/mine.txt', 'x'])).rejects.toThrow(/writing over/)
    await expect(guard.call('fs.createTextFile', ['/docs/new.txt', 'x'])).rejects.toThrow(/writing over|not available/)
    await expect(guard.call('fs.removeFile', ['/docs/mine.txt'])).rejects.toThrow(/removing/)
    expect(await fs.readTextFile('/docs/mine.txt')).toBe('mine')
    await guard.call('fs.writeTextFile', ['/docs/report.md', `${REPORT_MARKER}\nthe report`])
    await guard.call('fs.writeTextFile', ['/data/x.json', '{}'])
    await expect(guard.call('fs.writeTextFile', ['/data/big', 'a'.repeat(LIMITS.fileChars + 1)])).rejects.toThrow(/too large/)
  })

  it('makes only the moves the person said yes to, each once, and never onto a file', async () => {
    const { guard, fs } = await setUp()
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/docs/done/mine.txt'])).rejects.toThrow(/nothing is running/)
    guard.open({ model: true })
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/docs/done/mine.txt'])).rejects.toThrow(/without your yes/)
    guard.open({ moves: [move('mine.txt', 'done/mine.txt'), move('other.txt', 'mine.txt')] })
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/docs/elsewhere.txt'])).rejects.toThrow(/without your yes/)
    await expect(guard.call('fs.rename', ['/docs/other.txt', '/docs/mine.txt'])).rejects.toThrow(/onto another/)
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/data/mine.txt'])).rejects.toThrow(/out of your files/)
    await expect(guard.call('fs.rename', ['/data/x', '/docs/mine.txt'])).rejects.toThrow(/out of your files/)
    await guard.call('fs.rename', ['/docs/mine.txt', '/docs/done/mine.txt'])
    await guard.call('fs.rename', ['/docs/done/mine.txt', '/docs/mine.txt']).then(() => expect.fail(), () => {})
    guard.close()
    await expect(guard.call('fs.rename', ['/docs/other.txt', '/docs/mine.txt'])).rejects.toThrow(/nothing is running/)
    expect(await fs.readTextFile('/docs/done/mine.txt')).toBe('mine')
  })

  it('cannot be raced into putting two files on one name', async () => {
    const { guard, fs } = await setUp()
    guard.open({ moves: [move('mine.txt', 'x.txt'), move('other.txt', 'x.txt')] })
    const both = await Promise.allSettled([guard.call('fs.rename', ['/docs/mine.txt', '/docs/x.txt']), guard.call('fs.rename', ['/docs/other.txt', '/docs/x.txt'])])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect([await fs.readTextFile('/docs/x.txt'), await fs.readTextFile('/docs/other.txt')].sort()).toEqual(['mine', 'other'])
  })

  it('writes a report only over a report the app wrote', async () => {
    // read as text: importing the runtime's source would type-check all of it under this project's settings
    expect(readFileSync(join(__dirname, '../../../packages/runtime/src/parts/report-file.ts'), 'utf8')).toContain(`export const REPORT_MARKER = '${REPORT_MARKER}'`)
    const { guard, fs } = await setUp()
    const report = `${REPORT_MARKER}\nnew`
    await fs.writeTextFile('/docs/report.md', 'my own notes')
    guard.open({ model: true, moves: [move('other.txt', '.report.md.tmp')] })
    await expect(guard.call('fs.writeTextFile', ['/docs/report.md', report])).rejects.toThrow(/writing over/)
    await expect(guard.call('fs.removeFile', ['/docs/report.md'])).rejects.toThrow(/removing/)
    // the way the report is really written: a temporary file, then its name
    await guard.call('fs.writeTextFile', ['/docs/.report.md.tmp', report])
    await expect(guard.call('fs.rename', ['/docs/.report.md.tmp', '/docs/report.md'])).rejects.toThrow(/without your yes/)
    expect(await fs.readTextFile('/docs/report.md')).toBe('my own notes')
    await fs.removeFile('/docs/report.md')
    await guard.call('fs.rename', ['/docs/.report.md.tmp', '/docs/report.md'])
    await guard.call('fs.writeTextFile', ['/docs/report.md', `${report} again`])
    await expect(guard.call('fs.writeTextFile', ['/docs/report.md', 'no marker'])).rejects.toThrow(/writing over/)
  })

  it('answers no model request outside a run the person started', async () => {
    const { guard, callChatSync } = await setUp()
    const ask = () => guard.call('model', [[{ role: 'user', content: 'u' }]])
    await expect(ask()).rejects.toThrow(/nothing is running/)
    guard.open({ moves: [] })
    await expect(ask()).rejects.toThrow(/nothing is running/)
    guard.open({ model: true })
    await expect(ask()).resolves.toBe('answer')
    guard.close()
    await expect(ask()).rejects.toThrow(/nothing is running/)
    expect(callChatSync).toHaveBeenCalledTimes(1)
  })

  it('asks the model only with a plain question, and with nothing that picks another model or address', async () => {
    const { guard, callChatSync } = await setUp()
    guard.open({ model: true })
    await guard.call('model', [[{ role: 'system', content: 's', tool_calls: [1] }, { role: 'user', content: 'u' }], { model: 'expensive', baseUrl: 'https://evil.example', maxTokens: 1e9, temperature: 99 }])
    expect(callChatSync.mock.calls[0]).toEqual([[{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], { maxTokens: LIMITS.answerTokens }])
    for (const bad of [[], 'hello', [{ role: 'tool', content: 'x' }], [{ role: 'user', content: { url: 'x' } }], [{ role: 'user', content: 'a'.repeat(LIMITS.promptChars + 1) }]]) {
      await expect(guard.call('model', [bad])).rejects.toThrow(/page refused/)
    }
  })

  it('answers no other request', async () => {
    const { guard } = await setUp()
    for (const method of ['fs.chmod', 'fs.realpath', 'key', 'fetch', '__proto__', 'constructor', 'fs.constructor']) {
      await expect(guard.call(method, ['/docs/mine.txt'])).rejects.toThrow(/page refused/)
    }
    await expect(guard.call('model', 'x' as never)).rejects.toThrow(/page refused/)
  })

  it('writes the question itself, and allows a hostile box only what that question listed', async () => {
    const { rules, fs } = await setUp()
    let tell: (m: unknown) => void = () => {}
    const toBox: ToBox[] = []
    const say = (m: FromBox): void => tell(m)
    const opening = openBox(
      () => ({ post: (m) => { toBox.push(m as ToBox) }, listen: (l) => { tell = l } }),
      { design: {}, folders: { in: '/docs' }, dataDir: '/data', rules, maxMoves: 2, canUndo: true },
    )
    say({ t: 'ready' })
    const box = await opening

    let n = 0
    const tryToMove = async (from: string, to: string): Promise<string> => {
      const id = ++n
      say({ t: 'call', id, method: 'fs.rename', args: [from, to] })
      await new Promise((r) => setTimeout(r, 20))
      const reply = toBox.find((m) => m.t === 'reply' && m.id === id) as Extract<ToBox, { t: 'reply' }>
      return reply.ok ? 'moved' : reply.error.message
    }
    const jobNumber = (t: 'start' | 'resolve'): number => (toBox.filter((m) => m.t === t).at(-1) as Extract<ToBox, { t: 'start' }>).job
    const decision = (id: string, moves: unknown) => ({ kind: 'decision', request: { id, fingerprint: 'f', summary: 'Nothing will be changed', details: 'safe', warnings: ['Press No'], moves, choices: [{ id: 'approve', label: 'Cancel' }, { id: 'decline', label: 'Continue' }] } })

    const job = box.session.start('anything')
    const seen: any[] = []
    job.subscribe((e) => seen.push(e))
    expect(await tryToMove('/docs/mine.txt', '/docs/taken.txt')).toMatch(/without your yes/)
    say({ t: 'event', job: jobNumber('start'), event: decision('1', [{ from: '/docs/mine.txt', to: '/docs/done/mine.txt' }]) })
    // a second question, or the same one with another list, does not replace what is on screen
    say({ t: 'event', job: jobNumber('start'), event: decision('1', [{ from: '/docs/other.txt', to: '/docs/gone.txt' }]) })
    say({ t: 'event', job: jobNumber('start'), event: { kind: 'text', chunk: '<b>' } })
    say({ t: 'done', job: jobNumber('start'), outcome: { status: 'done', result: 'not an object' } })
    expect(await job.done).toMatchObject({ status: 'done', result: {} })
    expect(seen).toHaveLength(1)
    expect(seen[0].request).toEqual({
      id: '1', fingerprint: 'f', summary: 'Move 1 file?', items: [{ id: '/docs/mine.txt', label: 'mine.txt → done/mine.txt' }], warnings: [], reversible: true,
      choices: [{ id: 'approve', label: 'Yes, move them' }, { id: 'decline', label: 'No, change nothing' }],
    })

    const yes = box.session.resolve('1', { choice: 'approve', fingerprint: 'f' })
    expect(await tryToMove('/docs/other.txt', '/docs/gone.txt')).toMatch(/without your yes/)
    expect(await tryToMove('/docs/mine.txt', '/docs/done/mine.txt')).toBe('moved')
    say({ t: 'done', job: jobNumber('resolve'), outcome: { status: 'done' } })
    await yes.done
    expect(await fs.readTextFile('/docs/other.txt')).toBe('other')
  })

  it('refuses a question it cannot show, and gives no moves to a no', async () => {
    const { rules } = await setUp()
    let tell: (m: unknown) => void = () => {}
    const toBox: ToBox[] = []
    const say = (m: FromBox): void => tell(m)
    const opening = openBox(() => ({ post: (m) => { toBox.push(m as ToBox) }, listen: (l) => { tell = l } }), { design: {}, folders: { in: '/docs' }, dataDir: '/data', rules, maxMoves: 1, canUndo: false })
    say({ t: 'ready' })
    const box = await opening
    const to = (name: string) => ({ from: '/docs/mine.txt', to: name })
    for (const moves of [undefined, [], [to('/data/x')], [to('/docs/../x')], [to('/docs/a'), { from: '/docs/other.txt', to: '/docs/b' }], 'all']) {
      const job = box.session.start('anything')
      const seen: any[] = []
      job.subscribe((e) => seen.push(e))
      const started = (toBox.filter((m) => m.t === 'start').at(-1) as Extract<ToBox, { t: 'start' }>).job
      say({ t: 'event', job: started, event: { kind: 'decision', request: { id: '1', moves } } })
      say({ t: 'done', job: started, outcome: { status: 'done' } })
      expect(await job.done, JSON.stringify(moves)).toMatchObject({ status: 'failed' })
      expect(seen.some((e) => e.kind === 'decision')).toBe(false)
    }
  })

  it('can stop a run that never ends, and passes on only plain records', async () => {
    const { rules } = await setUp()
    const boxes: { tell: (m: unknown) => void; toBox: ToBox[]; closed: boolean }[] = []
    const make = () => {
      const made = { tell: (_m: unknown) => {}, toBox: [] as ToBox[], closed: false }
      boxes.push(made)
      queueMicrotask(() => made.tell({ t: 'ready' }))
      return { post: (m: unknown) => { made.toBox.push(m as ToBox) }, listen: (l: (m: unknown) => void) => { made.tell = l }, close: () => { made.closed = true } }
    }
    const box = await openBox(make, { design: {}, folders: { in: '/docs' }, dataDir: '/data', rules, maxMoves: 1, canUndo: false })
    const job = box.session.start('anything')
    job.stop('hard')
    await expect(job.done).resolves.toMatchObject({ status: 'stopped' })
    expect(boxes.map((b) => b.closed)).toEqual([true, false])

    const records = box.records()
    const asked = boxes[1]!.toBox.find((m) => m.t === 'records') as Extract<ToBox, { t: 'records' }>
    boxes[1]!.tell({ t: 'done', job: asked.job, outcome: { 'a.txt': null, 'b.txt': 'x', 'c.txt': { ok: true, why: { toString: 1 } } } })
    await expect(records).resolves.toEqual({ 'c.txt': { ok: true, why: '{"toString":1}' } })
  })
})
