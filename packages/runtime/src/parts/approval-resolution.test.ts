import { describe, expect, it } from 'vitest'
import { batchDeclineReply, chainedApprovalReason, chainSummaryReply, createApprovalLedger, declineReply, describeAppliedAction, formatDuration, loggedToolResult, networkContainmentNote } from './approval-resolution'

describe('approval resolution wording', () => {
  it('describes an applied action by kind', () => {
    expect(describeAppliedAction({ kind: 'write', path: 'a.txt' })).toBe('wrote a.txt')
    expect(describeAppliedAction({ kind: 'shell', command: 'ls', execution: { exitCode: 0 } })).toBe('ran `ls` (exit code 0)')
    expect(describeAppliedAction({ kind: 'shell', command: 'ls' })).toBe('ran `ls` (exit code n/a)')
    expect(describeAppliedAction({ kind: 'email', to: 'a@b', subject: 'S' })).toBe('sent an email to a@b ("S")')
    expect(describeAppliedAction({ kind: 'revert' })).toBeUndefined()
  })
  it('formats durations, declines, chain summaries and long results', () => {
    expect(formatDuration(250)).toBe('250 ms')
    expect(formatDuration(1500)).toBe('1.5 s')
    expect(declineReply(false)).toBe('Cancelled — nothing was written or run.')
    expect(declineReply(true)).toBe('Cancelled — that additional action was not run.')
    expect(chainSummaryReply('done', ['x'])).toBe('done')
    expect(chainSummaryReply('done', ['x', 'y'])).toBe('done\n\nEverything you approved for this request is done. What changed:\n- x\n- y')
    expect(loggedToolResult('abcdef', 3)).toBe('abc\n… (truncated, 6 chars total)')
    expect(networkContainmentNote().startsWith('\n\n[network-containment note')).toBe(true)
    expect(batchDeclineReply([{ item: 'i', content: 'c' }], ['r'])).toBe("Here's what I found before stopping, as requested:\n\n### i\nc\n\nNot attempted:\n- r")
  })
  it('words the next action of a chain by kind', () => {
    const show = { writeDiff: (p: string) => `diff ${p}`, emailBody: (b: string) => `body ${b}` }
    expect(chainedApprovalReason('P', { kind: 'write', path: 'f' }, show)).toBe('P\n\nNext, it also proposes writing to "f":\ndiff f')
    expect(chainedApprovalReason('P', { kind: 'shell', command: 'c', cwd: '/w' }, show)).toBe('P\n\nNext, it also proposes running: c\n  (cwd: /w)')
    expect(chainedApprovalReason('P', { kind: 'email', to: 't', subject: 's', body: 'b' }, show)).toBe('P\n\nNext, it also proposes sending an email:\n  To: t\n  Subject: s\n\nbody b')
    expect(chainedApprovalReason('P', { kind: 'revert' }, show)).toBeUndefined()
    // Every recipient is named: a chained email must not hide who else gets it.
    expect(chainedApprovalReason('P', { kind: 'email', to: 't', cc: 'c@x.io', bcc: 'hidden@x.io', subject: 's', body: 'b' }, show)).toContain('  To: t\n  Cc: c@x.io\n  Bcc: hidden@x.io\n  Subject: s')
    // A chained command keeps the warning that a first one gets.
    expect(chainedApprovalReason('P', { kind: 'shell', command: 'cat ../x', cwd: '/w' }, { ...show, mayLeaveWorkspace: () => true })).toContain('[Warning: this command references a path outside its working directory')
  })
})

describe('approval ledger', () => {
  it('keeps clauses and details in step and the chain of the request now approved', () => {
    const l = createApprovalLedger()
    l.record('wrote a')
    l.beginRequest('s', false)
    l.record('wrote b', 'wrote b:\n+x')
    l.beginRequest('s', true)
    l.record('ran c')
    expect(l.appliedActionDetails).toEqual(['wrote a', 'wrote b:\n+x', 'ran c'])
    expect(l.chain('s')).toEqual(['wrote b', 'ran c'])
    expect(l.chain('other')).toEqual(['ran c'])
  })
  it('keeps the last few command outputs, a long one cut in the middle', () => {
    const l = createApprovalLedger({ recentCommands: 2, outputCap: 10, keep: 3 })
    l.recordCommandOutput('a', 'short')
    l.recordCommandOutput('b', '0123456789ABC')
    l.recordCommandOutput('c', 'z')
    expect(l.recentCommandOutputs).toEqual([{ command: 'b', output: '012\n[… middle of the output not shown …]\nABC' }, { command: 'c', output: 'z' }])
  })
  it('remembers sessions that hit the network containment', () => {
    const l = createApprovalLedger()
    expect(l.networkDenied('s')).toBe(false)
    l.markNetworkDenied('s')
    expect(l.networkDenied('s')).toBe(true)
  })
  it('refuses a second overlapping resolution of one id and releases it afterwards, also on a throw', async () => {
    const l = createApprovalLedger()
    let release = (): void => {}
    const first = l.exclusive('x', () => new Promise<string>((r) => { release = () => r('ok') }))
    await expect(l.exclusive('x', async () => 'no')).rejects.toThrow('Pending action "x" is already being resolved')
    release()
    expect(await first).toBe('ok')
    await expect(l.exclusive('x', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(await l.exclusive('x', async () => 'again')).toBe('again')
  })
})

import { appliedActionReply, shellStatusLine, appliedToolCallLabel, addTokenUsage, proposedAnyOf } from './approval-resolution'

describe('applied action wording', () => {
  it('words a write, an undo and an email', () => {
    expect(appliedActionReply({ kind: 'write', path: 'a.txt', content: 'x\ny\n' })).toBe('Wrote "a.txt" (2 lines, 4 bytes).')
    expect(appliedActionReply({ kind: 'write', path: 'a.txt', content: '' })).toBe('Wrote "a.txt" (0 lines, 0 bytes).')
    expect(appliedActionReply({ kind: 'write', path: 'a.txt', content: 'x' })).toBe('Wrote "a.txt" (1 line, 1 byte).')
    expect(appliedActionReply({ kind: 'revert', revertedEntryId: 'u1', restore: [{ path: 'a' }, { path: 'b' }], remove: ['c'] })).toBe('Reverted "u1" — restored "a", "b" and removed "c".')
    expect(appliedActionReply({ kind: 'email', to: 'x@y', subject: 'S' })).toBe('Sent the email to x@y — subject "S".')
  })
  it('words a command and names each tool call', () => {
    expect(shellStatusLine({ command: 'ls', execution: { exitCode: 0 } })).toBe('Ran `ls` (exit code 0):')
    expect(shellStatusLine({ command: 'ls', execution: { exitCode: null, timedOut: true } }, 1500)).toBe('Ran `ls` (exit code n/a, timed out, 1.5 s):')
    expect(appliedToolCallLabel({ kind: 'shell', command: 'ls', cwd: '/w' })).toBe('run_shell_command({"command":"ls","cwd":"/w"})')
    expect(appliedToolCallLabel({ kind: 'revert', revertedEntryId: 'u' })).toBe('undo_action({"id":"u"})')
  })
  it('adds usage and spots a proposed staged tool', () => {
    expect(addTokenUsage(undefined, { inputTokens: 1, outputTokens: 2 })).toEqual({ inputTokens: 1, outputTokens: 2, costUsd: undefined })
    expect(addTokenUsage({ inputTokens: 1, outputTokens: 2, costUsd: 1 }, { inputTokens: 1, outputTokens: 1, costUsd: 2 })).toEqual({ inputTokens: 2, outputTokens: 3, costUsd: 3 })
    expect(proposedAnyOf([{ role: 'assistant', toolCalls: [{ name: 'write_file' }] }], new Set(['write_file']))).toBe(true)
    expect(proposedAnyOf(undefined, new Set(['write_file']))).toBe(false)
  })
})
