// The page's checks, with the box taken to be hostile: it asks for whatever it likes.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import type { ILLMClient } from '@buildaharness/runtime'
import { openIdbFsBackend } from '@buildaharness/runtime/browser'
import { createGuard, LIMITS } from './guard'
import { openBox } from './host'
import type { FromBox, ToBox } from './protocol'

async function setUp(maxMoves = 1) {
  const fs = await openIdbFsBackend({ factory: null })
  await fs.mkdir('/docs')
  await fs.writeTextFile('/docs/mine.txt', 'mine')
  await fs.writeTextFile('/docs/other.txt', 'other')
  await fs.writeTextFile('/secret.txt', 'secret')
  const callChatSync = vi.fn(async (..._args: unknown[]) => 'answer')
  const rules = () => ({ fs, folders: ['/docs'], dataDir: '/data', reports: ['/docs/report.md'], maxMoves, client: async () => ({ callChatSync }) as unknown as ILLMClient })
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
    await expect(guard.call('fs.writeTextFile', ['/docs/mine.txt', 'x'])).rejects.toThrow(/writing over/)
    await expect(guard.call('fs.createTextFile', ['/docs/new.txt', 'x'])).rejects.toThrow(/writing over|not available/)
    await expect(guard.call('fs.removeFile', ['/docs/mine.txt'])).rejects.toThrow(/removing/)
    expect(await fs.readTextFile('/docs/mine.txt')).toBe('mine')
    await guard.call('fs.writeTextFile', ['/docs/report.md', 'the report'])
    await guard.call('fs.writeTextFile', ['/data/x.json', '{}'])
    await expect(guard.call('fs.writeTextFile', ['/data/big', 'a'.repeat(LIMITS.fileChars + 1)])).rejects.toThrow(/too large/)
  })

  it('moves nothing without a yes, no more than the yes allows, and never onto a file', async () => {
    const { guard, fs } = await setUp(1)
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/docs/done/mine.txt'])).rejects.toThrow(/without your yes/)
    guard.allowMoves(true)
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/docs/other.txt'])).rejects.toThrow(/onto another/)
    await expect(guard.call('fs.rename', ['/docs/mine.txt', '/data/mine.txt'])).rejects.toThrow(/out of your files/)
    await expect(guard.call('fs.rename', ['/data/x', '/docs/mine.txt'])).rejects.toThrow(/out of your files/)
    await guard.call('fs.rename', ['/docs/mine.txt', '/docs/done/mine.txt'])
    await expect(guard.call('fs.rename', ['/docs/other.txt', '/docs/done/other.txt'])).rejects.toThrow(/without your yes/)
    guard.allowMoves(false)
    expect(await fs.readTextFile('/docs/done/mine.txt')).toBe('mine')
  })

  it('asks the model only with a plain question, and with nothing that picks another model or address', async () => {
    const { guard, callChatSync } = await setUp()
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

  it('gives a hostile box no moves from a start or a declined decision, and shows only plain text from it', async () => {
    const { rules, fs } = await setUp(5)
    let tell: (m: unknown) => void = () => {}
    const toBox: ToBox[] = []
    const say = (m: FromBox): void => tell(m)
    const opening = openBox({ post: (m) => { toBox.push(m as ToBox) }, listen: (l) => { tell = l } }, { design: {}, folders: {}, dataDir: '/data', rules })
    say({ t: 'ready' })
    const box = await opening

    const tryToMove = async (): Promise<string> => {
      say({ t: 'call', id: 1, method: 'fs.rename', args: ['/docs/mine.txt', '/docs/taken.txt'] })
      await new Promise((r) => setTimeout(r, 20))
      const reply = toBox.filter((m) => m.t === 'reply').at(-1) as Extract<ToBox, { t: 'reply' }>
      return reply.ok ? 'moved' : reply.error.message
    }

    const job = box.session.start('anything')
    const seen: unknown[] = []
    job.subscribe((e) => seen.push(e))
    expect(await tryToMove()).toMatch(/without your yes/)
    const started = toBox.find((m) => m.t === 'start') as Extract<ToBox, { t: 'start' }>
    say({ t: 'event', job: started.job, event: { kind: 'decision', request: { id: 1, summary: { toString: 'x' }, items: [{ id: {}, label: { a: 1 } }], warnings: 'all', choices: [{ id: 'approve', label: 'Yes' }, { id: 'run', label: 'No' }] } } })
    say({ t: 'event', job: started.job, event: { kind: 'text', chunk: '<b>' } })
    say({ t: 'done', job: started.job, outcome: { status: 'done', result: 'not an object' } })
    expect(await job.done).toMatchObject({ status: 'done', result: {} })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'decision', request: { id: '1', summary: '{"toString":"x"}', items: [{ id: '{}', label: '{"a":1}' }], warnings: [], choices: [{ id: 'approve', label: 'Yes' }] } })

    box.session.resolve('1', { choice: 'decline', fingerprint: 'f' })
    expect(await tryToMove()).toMatch(/without your yes/)
    expect(await fs.readTextFile('/docs/mine.txt')).toBe('mine')
  })
})
