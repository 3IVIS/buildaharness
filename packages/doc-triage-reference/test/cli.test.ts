// @vitest-environment node
// The command line, over a real temporary folder and a scripted model. Answers to prompts are typed when the prompt appears.
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileSettingsStore, nodeFsBackend } from '@buildaharness/app-node'
import { scriptedModel } from '@buildaharness/runtime/testkit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli.js'
import type { Platform } from '../src/ports.js'
import { judgesEverything } from './helpers.js'

describe('the command line', () => {
  let dir: string
  let root: string
  let model: ReturnType<typeof scriptedModel>
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'doc-triage-cli-'))
    root = join(dir, 'docs')
    await mkdir(root)
    model = scriptedModel(judgesEverything((id) => id !== 'b.txt'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const platform = (extra: Partial<Platform> = {}): Platform => ({
    fs: nodeFsBackend({ privateRoots: [join(dir, 'data')] }),
    dataDir: join(dir, 'data'),
    settings: fileSettingsStore(join(dir, 'data', 'settings.json')),
    configFile: join(dir, 'config', 'config.json'),
    client: model,
    ...extra,
  })

  /** Runs the command line; `answers` are typed, in order, each when the app asks something. */
  async function cli(argv: string[], opts: { env?: Record<string, string>; answers?: string[]; platform?: Platform } = {}): Promise<{ code: number; out: string }> {
    const input = new PassThrough()
    const output = new PassThrough()
    let out = ''
    const answers = [...(opts.answers ?? [])]
    if (answers.length === 0) input.end() // nobody to ask
    output.on('data', (chunk: Buffer) => {
      out += chunk.toString()
      if (/\?\s*(\(y\/N\)\s*)?$|: $|\(y\/N\) $/.test(out) && answers.length) input.write(`${answers.shift()}\n`)
    })
    const code = await runCli({ argv, env: { DOCTRIAGE_FOLDER: root, ...opts.env }, input, output, platform: opts.platform ?? platform() })
    return { code, out }
  }

  it('shows help, the version and a clear error for what it does not know', async () => {
    expect((await cli(['--help'])).out).toContain('review')
    expect(await cli(['--version'])).toEqual({ code: 0, out: '0.1.0\n' })
    const bad = await cli(['review', '--agian'])
    expect(bad.code).toBe(2)
    expect(bad.out).toContain('Unknown option')
    expect((await cli([])).code).toBe(2)
  })

  it('says what is missing before it does anything', async () => {
    expect((await cli(['list'], { env: { DOCTRIAGE_FOLDER: '' } })).out).toContain('No folder is set')
    expect((await cli(['list'], { env: { DOCTRIAGE_FOLDER: join(dir, 'nope') } })).out).toContain('is not a folder')
    expect((await cli(['list'], { env: { DOCTRIAGE_CAP_USD: '0' } })).out).toContain('above zero')
    // no key and no client of its own: the review says so, and nothing was asked
    const noKey = await cli(['review'], { platform: platform({ client: undefined }) })
    expect(noKey.code).toBe(1)
    expect(noKey.out).toContain('No API key is set')
  })

  it('keeps settings in a file, masks the key, and lets an environment variable win', async () => {
    expect((await cli(['config', 'set', 'folder', root], { env: { DOCTRIAGE_FOLDER: '' } })).code).toBe(0)
    expect((await cli(['config', 'set', 'apiKey', 'sk-secret-value-123'])).code).toBe(0)
    expect((await cli(['config', 'set', 'backend', 'nowhere'])).code).toBe(2)
    expect((await cli(['config', 'set', 'capUsd', '-1'])).code).toBe(2)
    const shown = (await cli(['config', 'get'], { env: { DOCTRIAGE_CAP_USD: '3' } })).out
    expect(shown).not.toContain('sk-secret-value-123')
    expect(shown).toContain('capUsd')
    expect(shown).toContain('3')
    expect(await readFile(join(dir, 'config', 'config.json'), 'utf8')).toContain('sk-secret-value-123')
    expect((await cli(['config', 'get', 'nothing'])).code).toBe(2)
  })

  it('lists, reviews, and says what it left out', async () => {
    await writeFile(join(root, 'a.txt'), 'Please pay by Friday.')
    await writeFile(join(root, 'b.txt'), 'Lunch.')
    await writeFile(join(root, 'photo.png'), 'x')
    const listed = await cli(['list'])
    expect(listed.out).toContain('2 documents')
    expect(listed.out).toContain('photo.png: not a document type')
    const reviewed = await cli(['review'])
    expect(reviewed.code).toBe(0)
    expect(reviewed.out).toContain('Judged 2, already judged 0.')
    expect(reviewed.out).toContain('needs action: a.txt: because of a.txt')
    expect(reviewed.out).toContain('no action: b.txt')
    expect((await cli(['review'])).out).toContain('Judged 0, already judged 2.')
    expect(model.calls).toHaveLength(1)
    expect((await cli(['review', '--again'])).out).toContain('Judged 2')
    expect(model.calls).toHaveLength(2)
  })

  it('moves after a yes and undoes after a yes; a no or no terminal moves nothing', async () => {
    await writeFile(join(root, 'a.txt'), 'Please pay by Friday.')
    await writeFile(join(root, 'b.txt'), 'Lunch.')
    await cli(['review'])

    const declined = await cli(['move'], { answers: ['n'] })
    expect(declined.out).toContain('Move 1 file')
    expect(declined.out).toContain('a.txt -> needs-action/a.txt')
    expect(declined.out).toContain('Declined; nothing was done.')
    expect(await readdir(root)).toEqual(['a.txt', 'b.txt'])

    // nobody to ask: the input ends without an answer
    const silent = await cli(['move'])
    expect(silent.out).toContain('Declined; nothing was done.')
    expect(await readdir(root)).toEqual(['a.txt', 'b.txt'])

    const refused = await cli(['move'], { env: { DOCTRIAGE_NON_INTERACTIVE_APPROVAL: 'decline' }, answers: ['y'] })
    expect(refused.out).toContain('Declined')
    expect((await readdir(root)).sort()).toEqual(['a.txt', 'b.txt'])

    const moved = await cli(['move'], { answers: ['y'] })
    expect(moved.code).toBe(0)
    expect(moved.out).toContain('Moved 1 file.')
    expect((await readdir(root)).sort()).toEqual(['b.txt', 'needs-action'])
    expect(await readFile(join(root, 'needs-action', 'a.txt'), 'utf8')).toBe('Please pay by Friday.')

    const back = await cli(['undo'], { answers: ['y'] })
    expect(back.out).toContain('needs-action/a.txt -> a.txt')
    expect(back.out).toContain('Moved back 1 file.')
    expect((await readdir(root)).sort()).toEqual(['a.txt', 'b.txt', 'needs-action'])
    expect((await cli(['undo'])).out).toContain('There is no move to undo.')
  })

  it('lets the person leave a file out of a move', async () => {
    await writeFile(join(root, 'a.txt'), 'pay')
    await writeFile(join(root, 'c.txt'), 'sign')
    await cli(['review'])
    const r = await cli(['move'], { answers: ['1'] })
    expect(r.out).toContain('1) a.txt -> needs-action/a.txt')
    expect(r.out).toContain('Moved 1 file.')
    expect((await readdir(root)).sort()).toEqual(['a.txt', 'needs-action'])
  })

  it('puts no control character from a file name or a model answer on the terminal', async () => {
    const name = 'red\u001b[31m\u001b]0;pwned\u0007‮evil.txt'
    await writeFile(join(root, name), 'Please pay.')
    await writeFile(join(root, 'ok.txt'), 'x')
    model = scriptedModel(async (call) => ({
      json: { judged: [...call.user.matchAll(/^Document: (.*)$/gm)].map((m) => ({ documentId: m[1], needsAction: true, reason: 'clear the screen \u001b[2J now' })) },
    }))
    for (const argv of [['list'], ['review'], ['move']]) {
      const { out } = await cli(argv, { platform: platform({ client: model }), answers: ['n'] })
      expect(out, argv.join(' ')).not.toMatch(/[\u001b\u0007‮]/)
    }
    expect((await cli(['review'], { platform: platform({ client: model }) })).code).toBe(0)
  })

  it('stops on a spending cap and says how to raise it', async () => {
    for (let i = 0; i < 12; i++) await writeFile(join(root, `d${String(i).padStart(2, '0')}.txt`), `t${i}`)
    model = scriptedModel(async (call) => ({ ...((await judgesEverything()(call)) as { json: unknown }), usage: { inputTokens: 5_000_000, outputTokens: 0 } }))
    const r = await cli(['review'], { env: { DOCTRIAGE_CAP_USD: '0.01' }, platform: platform({ client: model }) })
    expect(r.code).toBe(1)
    expect(r.out).toContain('Not asked (2): d10.txt, d11.txt')
    expect(r.out).toContain('config set capUsd')
  })
})
