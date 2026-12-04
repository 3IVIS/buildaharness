import { describe, expect, it } from 'vitest'
import { shellApprovalReason, unreadWriteRefusal } from './tool-staging'

describe('tool_staging guards', () => {
  it('adds the warning only for a command that may leave the workspace', () => {
    expect(shellApprovalReason('ls', '/w', false)).toBe('Proposes running: ls\n  (cwd: /w)')
    expect(shellApprovalReason('cat /etc/x', '/w', true)).toContain('[Warning: this command references a path outside its working directory')
  })
  const ports = (over: Partial<Parameters<typeof unreadWriteRefusal>[1]> = {}) => ({ exists: async () => true, relative: (p: string) => p, readThisTurn: () => false, knownToSession: () => false, ...over })
  it('refuses a write over an unread existing file', async () => {
    expect(await unreadWriteRefusal({ path: 'a.ts' }, ports())).toContain('"a.ts" already exists and has not been read')
  })
  it('lets a write go ahead for a new file, a file read this turn or in the session, a bad path, or no path', async () => {
    expect(await unreadWriteRefusal({ path: 'a' }, ports({ exists: async () => false }))).toBeUndefined()
    expect(await unreadWriteRefusal({ path: 'a' }, ports({ readThisTurn: () => true }))).toBeUndefined()
    expect(await unreadWriteRefusal({ path: 'a' }, ports({ knownToSession: () => true }))).toBeUndefined()
    expect(await unreadWriteRefusal({ path: 'a' }, ports({ exists: async () => { throw new Error('outside') } }))).toBeUndefined()
    expect(await unreadWriteRefusal({}, ports())).toBeUndefined()
  })
})
