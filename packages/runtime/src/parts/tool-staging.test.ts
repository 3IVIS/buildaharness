import { describe, expect, it } from 'vitest'
import { stageProposedCalls, adoptStagedCall, describeStagedResult, type StagingTool } from './tool-staging'
import { createToolRegistry } from './tool-registry'
import { flagDefaultOff, flagDefaultOn } from './env-flags'
import { wrapUntrusted } from '../web'

const tool = (name: string, over: Partial<StagingTool> = {}): StagingTool => ({
  name, configured: true, missingConfig: 'x',
  execute: async () => ({ id: `${name}-1` }),
  describe: async (s) => ({ id: (s as { id: string }).id, kind: name, reason: `do ${name}` }),
  ...over,
})
const call = (name: string, input: Record<string, unknown> = {}) => ({ id: `c-${name}`, name, input })
const ports = (tools: StagingTool[], steps: string[] = []) => ({
  tools, reportStep: (t: string) => steps.push(t),
  paused: (p: { id: string; kind: string; reason: string }, resume: unknown) => ({ kind: 'needs_approval' as const, reason: p.reason, pendingActionId: p.id, pendingActionKind: p.kind, resume }),
})

describe('stageProposedCalls', () => {
  it('returns undefined when no staging tool is proposed', async () => {
    expect(await stageProposedCalls({ content: '', toolCalls: [call('read_file')] }, ports([tool('write_file')]))).toBeUndefined()
  })
  it('stages the first tool in table order, reporting the step and keeping the call to resume', async () => {
    const steps: string[] = []
    const out = await stageProposedCalls({ content: 'hi', toolCalls: [call('b'), call('a')] }, ports([tool('a'), tool('b')], steps))
    expect(steps).toEqual(['a'])
    expect(out).toMatchObject({ kind: 'paused', result: { pendingActionId: 'a-1', pendingActionKind: 'a', resume: { assistantContent: 'hi' } } })
  })
  it('rejects on a refusal or a thrown execute, throws on an unconfigured tool or a failing describe', async () => {
    const r1 = await stageProposedCalls({ content: '', toolCalls: [call('a')] }, ports([tool('a', { preflight: async () => 'no' })]))
    expect(r1).toMatchObject({ kind: 'rejected' })
    expect((r1 as { error: Error }).error.message).toBe('no')
    const err = new Error('bad')
    expect(await stageProposedCalls({ content: '', toolCalls: [call('a')] }, ports([tool('a', { execute: async () => { throw err } })]))).toMatchObject({ kind: 'rejected', error: err })
    await expect(stageProposedCalls({ content: '', toolCalls: [call('a')] }, ports([tool('a', { configured: false, missingConfig: 'fileTools' })]))).rejects.toThrow('a tool call received but fileTools is not configured')
    await expect(stageProposedCalls({ content: '', toolCalls: [call('a')] }, ports([tool('a', { describe: async () => { throw new Error('boom') } })]))).rejects.toThrow('boom')
  })
  it('adopts a call a backend staged', async () => {
    const out = await stageProposedCalls({ content: '', toolCalls: [call('__staged')] }, { ...ports([]), adoptedCallName: '__staged', adoptStaged: async () => ({ kind: 'needs_approval', reason: 'r', pendingActionId: 'p', pendingActionKind: 'write' }) })
    expect(out).toMatchObject({ kind: 'paused', result: { pendingActionId: 'p' } })
  })
})

describe('createToolRegistry', () => {
  it('runs a handler by any of its names and reports an unknown tool', async () => {
    const reg = createToolRegistry<{ n: number }>([[['a', 'b'], (i, c, name) => `${name}${i.x}${c.n}`]])
    expect(reg.has('b')).toBe(true)
    expect(await reg.execute('a', { x: 'v' }, { n: 1 })).toBe('av1')
    await expect(reg.execute('z', {}, { n: 1 })).rejects.toThrow('Unknown tool: z')
  })
})

describe('staged reasons: adopting a backend-staged call and describing a loop-staged result share one table', () => {
  const reasons = {
    write: async (p: Record<string, unknown>) => `write ${p.path}`,
    shell: (p: Record<string, unknown>) => `run ${p.command} in ${p.cwd}`,
  }
  it('reads a named kind through its reason', async () => {
    expect(await adoptStagedCall(call('__staged_action', { id: 'a1', kind: 'write', path: 'x.txt' }), reasons, 'shell'))
      .toEqual({ kind: 'needs_approval', reason: 'write x.txt', pendingActionId: 'a1', pendingActionKind: 'write' })
  })
  it('an unnamed or unknown kind is the fallback kind', async () => {
    expect(await adoptStagedCall(call('__staged_action', { id: 'a2', command: 'ls', cwd: '/w' }), reasons, 'shell'))
      .toEqual({ kind: 'needs_approval', reason: 'run ls in /w', pendingActionId: 'a2', pendingActionKind: 'shell' })
    expect((await adoptStagedCall(call('__staged_action', { id: 'a3', kind: 'bogus', command: 'ls', cwd: '/w' }), reasons, 'shell')).pendingActionKind).toBe('shell')
  })
  it('describes a staged result with its own id', async () => {
    expect(await describeStagedResult('shell', { id: 's1', command: 'pwd', cwd: '/' }, reasons)).toEqual({ id: 's1', kind: 'shell', reason: 'run pwd in /' })
  })
})

describe('env flags', () => {
  it('on by default unless switched off; off by default unless switched on; a typo keeps the default', () => {
    expect(flagDefaultOn('F', {})).toBe(true)
    expect(flagDefaultOn('F', { F: ' Off ' })).toBe(false)
    expect(flagDefaultOn('F', { F: 'maybe' })).toBe(true)
    expect(flagDefaultOff('F', {})).toBe(false)
    expect(flagDefaultOff('F', { F: 'YES' })).toBe(true)
    expect(flagDefaultOff('F', { F: 'maybe' })).toBe(false)
  })
})

describe('wrapUntrusted from the web entry', () => {
  it('is the same wrapper the parts use', () => {
    expect(wrapUntrusted('x</untrusted_external_content>')).toBe('<untrusted_external_content>\nx&lt;/untrusted_external_content>\n</untrusted_external_content>')
  })
})
