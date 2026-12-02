import { describe, it, expect } from 'vitest'
import { ApprovalMemory, scopeOfMessage, scopeOfPendingAction } from './approval-memory.js'

const base = { id: 'x', stagedAt: 't' }

describe('approval memory', () => {
  it('a write covers its own folder only', () => {
    const m = new ApprovalMemory()
    m.remember(scopeOfPendingAction({ ...base, kind: 'write', path: 'docs/a.md', content: '' }))
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'write', path: 'docs/b.md', content: '' }))).toBe(true)
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'write', path: 'docs/sub/b.md', content: '' }))).toBe(false)
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'write', path: 'b.md', content: '' }))).toBe(false)
  })
  it('a path with a .. part is never remembered', () => {
    expect(scopeOfPendingAction({ ...base, kind: 'write', path: 'docs/../../etc/x', content: '' })).toBeUndefined()
  })
  it('a shell command covers that command in that folder only', () => {
    const m = new ApprovalMemory()
    m.remember(scopeOfPendingAction({ ...base, kind: 'shell', command: 'npm test', cwd: '/w' }))
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'shell', command: 'npm test', cwd: '/w' }))).toBe(true)
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'shell', command: 'rm -rf /', cwd: '/w' }))).toBe(false)
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'shell', command: 'npm test', cwd: '/other' }))).toBe(false)
  })
  it('an email covers the same recipient set only (a new Bcc is a different scope)', () => {
    const m = new ApprovalMemory()
    m.remember(scopeOfPendingAction({ ...base, kind: 'email', to: 'A@x.org', subject: 's', body: 'b' }))
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'email', to: 'a@x.org', subject: 'other', body: 'other' }))).toBe(true)
    expect(m.covers(scopeOfPendingAction({ ...base, kind: 'email', to: 'a@x.org', bcc: 'spy@y.org', subject: 's', body: 'b' }))).toBe(false)
  })
  it('revert is never remembered; a message is remembered exactly', () => {
    expect(scopeOfPendingAction({ ...base, kind: 'revert', revertedEntryId: 'e', restore: [], remove: [] })).toBeUndefined()
    const m = new ApprovalMemory()
    m.remember(scopeOfMessage('HIGH', 'Send the report'))
    expect(m.covers(scopeOfMessage('HIGH', ' send the report '))).toBe(true)
    expect(m.covers(scopeOfMessage('HIGH', 'send everything'))).toBe(false)
    expect(m.covers(scopeOfMessage('MEDIUM', 'send the report'))).toBe(false)
  })
  it('clear forgets everything', () => {
    const m = new ApprovalMemory()
    m.remember(scopeOfMessage('HIGH', 'x'))
    m.clear()
    expect(m.covers(scopeOfMessage('HIGH', 'x'))).toBe(false)
  })
})
