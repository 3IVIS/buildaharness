// @vitest-environment node
// A durable run with its process really killed (SIGKILL) and carried on in another one.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const viteNode = join(dirname(createRequire(import.meta.url).resolve('vite-node/package.json')), 'vite-node.mjs')

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'durable-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** Runs one process; when `killOn` shows up in its output it is killed. Resolves with its output. */
function run(args: string[], killOn?: string): Promise<{ out: string; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [viteNode, '--config', join(here, '../vitest.config.ts'), join(here, 'durable-child.ts'), dir, ...args], {
      cwd: join(here, '..'),
    })
    let out = ''
    const read = (chunk: Buffer) => {
      out += chunk.toString()
      if (killOn && out.includes(killOn)) child.kill('SIGKILL')
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('error', reject)
    child.on('close', (_code, signal) => resolve({ out, signal }))
  })
}

const effects = async () => (await readFile(join(dir, 'effects.log'), 'utf8')).trim().split('\n').sort()

describe('a run whose process is killed', { timeout: 60_000 }, () => {
  it('asks the pending approval again in the new process and repeats nothing', async () => {
    const first = await run(['approval', 'start', 'approval'], 'HOLDING approval')
    expect(first.signal, first.out).toBe('SIGKILL')
    // both branches ran as far as they could; nothing was sent
    expect(await effects()).toEqual(['first', 'left', 'note'])

    const second = await run(['approval', 'resume', 'none'])
    expect(second.out).toContain('ASKED test.send@1')
    expect(second.out).toContain('"sent":true')
    expect(await effects()).toEqual(['first', 'left', 'note', 'send'])

    // a finished run gives its result again without doing anything
    const third = await run(['approval', 'resume', 'none'])
    expect(third.out).toContain('"sent":true')
    expect(third.out).not.toContain('ASKED')
    expect(await effects()).toEqual(['first', 'left', 'note', 'send'])
  })

  it('does not run a node again that was killed during its effect, until told what to do', async () => {
    const first = await run(['approval', 'start', 'effect'], 'HOLDING effect')
    expect(first.signal, first.out).toBe('SIGKILL')

    const second = await run(['approval', 'resume', 'none'])
    expect(second.out).toContain('FAILED FlowInterruptedError')
    expect(second.out).toContain('"sub/send"')
    expect(second.out).not.toContain('ASKED')

    const third = await run(['approval', 'resume', 'none', JSON.stringify({ 'sub/send': { action: 'completed', stateUpdate: { sent: true } } })])
    expect(third.out).toContain('"sent":true')
    expect(third.out).not.toContain('ASKED')
    expect(await effects()).toEqual(['first', 'left', 'note', 'send'])
  })

  it('asks for approval again when told to run the interrupted node again', async () => {
    await run(['approval', 'start', 'effect'], 'HOLDING effect')
    const second = await run(['approval', 'resume', 'none', JSON.stringify({ 'sub/send': { action: 'rerun' } })])
    expect(second.out).toContain('ASKED test.send@1')
    expect((await effects()).filter((line) => line === 'send')).toHaveLength(2)
  })

  it('waits at the same breakpoint in the new process', async () => {
    const first = await run(['breakpoint', 'start', 'approval'], 'HOLDING approval')
    expect(first.signal, first.out).toBe('SIGKILL')

    const second = await run(['breakpoint', 'resume', 'none'])
    expect(second.out).toContain('PAUSED review')
    expect(second.out).toContain('"decision":"yes"')
    expect(await effects()).toEqual(['first'])
  })
})
