// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const spawned: { command: string; args: unknown; options: Record<string, unknown>; proc: FakeProc }[] = []
type FakeProc = EventEmitter & { pid: number; stdout: EventEmitter & { destroy(): void }; stderr: EventEmitter & { destroy(): void }; kill: ReturnType<typeof vi.fn> }
let fake = false

vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  return {
    ...real,
    spawn: (command: string, ...rest: unknown[]) => {
      if (!fake) return (real.spawn as (...a: unknown[]) => unknown)(command, ...rest)
      const [args, options] = Array.isArray(rest[0]) ? [rest[0], rest[1]] : [undefined, rest[0]]
      const stream = () => Object.assign(new EventEmitter(), { destroy: () => {} })
      const proc = Object.assign(new EventEmitter(), { pid: 4242, stdout: stream(), stderr: stream(), kill: vi.fn() }) as FakeProc
      spawned.push({ command, args, options: options as Record<string, unknown>, proc })
      // the command itself runs until it is killed; taskkill ends it
      if (command.endsWith('taskkill.exe')) setImmediate(() => { proc.emit('close', 0); spawned[0]!.proc.emit('close', 1) })
      return proc
    },
  }
})

const { runShellCommand } = await import('./shell.js')
const { resetNetworkContainmentProxiesForTests } = await import('./network-containment.js')
const { nodeFsBackend, readOrdinaryTextFile, writeOrdinaryTextFile } = await import('./fs-backend.js')
const { jsonConfigStore } = await import('./json-config-store.js')

const platform = process.platform
afterEach(async () => {
  fake = false
  spawned.length = 0
  Object.defineProperty(process, 'platform', { value: platform })
  await resetNetworkContainmentProxiesForTests()
})

describe('runShellCommand on Windows', () => {
  it('keeps the child attached, asks for UTF-8, and ends the whole tree on a timeout', async () => {
    fake = true
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const result = await runShellCommand('ping -n 90 localhost', '.', { timeoutMs: 50 })
    expect(result.timedOut).toBe(true)
    expect(spawned[0]!.options).toMatchObject({ detached: false, windowsHide: true })
    expect(spawned[0]!.command).toMatch(/System32.cmd\.exe$/)
    const line = (spawned[0]!.args as string[]).at(-1)!
    expect(line).toMatch(/chcp\.com" 65001>nul & "[^"]*cmd\.exe" \/d \/s \/c "!BAH_COMMAND!""$/)
    expect((spawned[0]!.options.env as Record<string, string>).BAH_COMMAND).toBe('ping -n 90 localhost')
    expect(spawned[1]!.command).toMatch(/System32.taskkill\.exe$/)
    expect(spawned[1]!.args).toEqual(['/pid', '4242', '/t', '/f'])
  })
})

describe('the containment proxy', () => {
  it('does not keep the program running after the command', async () => {
    const listening = () => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length
    const before = listening()
    await runShellCommand('echo hi', process.cwd())
    expect(listening()).toBe(before)
  })
})

describe.skipIf(process.platform === 'win32')('a named pipe or a folder where a file is expected', () => {
  it('is refused, not waited on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ordinary-'))
    try {
      const pipe = join(dir, 'pipe')
      execFileSync('mkfifo', [pipe])
      mkdirSync(join(dir, 'folder'))
      for (const path of [pipe, join(dir, 'folder')]) {
        await expect(readOrdinaryTextFile(path)).rejects.toThrow('not an ordinary file')
        await expect(writeOrdinaryTextFile(path, 'x')).rejects.toThrow('not an ordinary file')
        await expect(nodeFsBackend().writeTextFile(path, 'x')).rejects.toThrow('not an ordinary file')
      }
      const warnings: string[] = []
      expect(await jsonConfigStore(pipe, { warn: (m) => warnings.push(m) }).load()).toEqual({})
      expect(warnings[0]).toContain('not an ordinary file')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 5_000)
})
