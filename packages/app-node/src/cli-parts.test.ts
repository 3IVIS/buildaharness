// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { commandLineHelp, parseCommandLine, type ArgSpec } from './args.js'
import { formatCommandHelp, isQuitCommand } from './commands.js'
import { createLineQueue } from './line-queue.js'
import { resolveNonInteractiveMode } from './non-interactive.js'

const SPEC: ArgSpec = {
  name: 'app',
  version: '1.2.3',
  options: { quiet: { type: 'boolean', short: 'q', help: 'say less' } },
  commands: { run: { help: 'run it', options: { out: { type: 'string', help: 'where' } } } },
}

describe('parseCommandLine', () => {
  it('reads a command, its options and the remaining words', () => {
    expect(parseCommandLine(['run', '-q', '--out', 'x', 'a', '--', '--b'], SPEC)).toEqual({ kind: 'run', command: 'run', options: { quiet: true, out: 'x' }, words: ['a', '--b'] })
    expect(parseCommandLine([], SPEC)).toEqual({ kind: 'run', options: {}, words: [] })
    expect(parseCommandLine(['constructor'], SPEC)).toEqual({ kind: 'run', options: {}, words: ['constructor'] })
  })

  it('has help and version, and refuses what it does not know', () => {
    expect(parseCommandLine(['-h'], SPEC)).toEqual({ kind: 'help' })
    expect(parseCommandLine(['run', '--version'], SPEC)).toEqual({ kind: 'version' })
    expect(parseCommandLine(['--yes'], SPEC).kind).toBe('error')
    expect(parseCommandLine(['--out', 'x'], SPEC).kind).toBe('error')
    expect(commandLineHelp(SPEC)).toContain('--out <value>')
  })
})

describe('commands', () => {
  it('pads usage so descriptions line up', () => {
    expect(formatCommandHelp([{ name: '/a', usage: '/a', description: 'one' }, { name: '/bb', usage: '/bb x', description: 'two' }])).toBe('  /a      one\n  /bb x   two')
  })

  it('takes only a bare quit word', () => {
    expect(isQuitCommand(' Exit ')).toBe(true)
    expect(isQuitCommand('exit strategy')).toBe(false)
  })
})

describe('createLineQueue', () => {
  it('runs one at a time, in order, and survives a throw', async () => {
    const seen: string[] = []
    const errors: unknown[] = []
    const queue = createLineQueue(async (line) => {
      seen.push(`start ${line}`)
      await new Promise((r) => setTimeout(r, line === 'a' ? 5 : 0))
      if (line === 'b') throw new Error('boom')
      seen.push(`end ${line}`)
    }, (e) => errors.push(e))
    for (const line of ['a', 'b', 'c']) void queue.enqueue(line)
    await queue.idle()
    expect(seen).toEqual(['start a', 'end a', 'start b', 'start c', 'end c'])
    expect(errors).toHaveLength(1)
  })
})

describe('resolveNonInteractiveMode', () => {
  it('accepts the two modes and warns about anything else', () => {
    const warn = vi.fn()
    expect(resolveNonInteractiveMode({ X: 'decline' }, 'X', warn)).toBe('decline')
    expect(resolveNonInteractiveMode({ X: 'require-tty' }, 'X', warn)).toBe('require-tty')
    expect(resolveNonInteractiveMode({}, 'X', warn)).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
    expect(resolveNonInteractiveMode({ X: 'yes' }, 'X', warn)).toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('X="yes"'))
  })
})
