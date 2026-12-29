/**
 * "Don't ask again" for approval prompts, scoped to the specific thing the person approved, and held in memory only
 * (never stored, so there is nothing stored to migrate; a process start and `/clear` both begin empty).
 *
 * What one "yes, don't ask again" covers:
 *  - write: files in the same folder as the approved file (the folder, not a parent or a sibling folder);
 *  - shell: that exact command in that exact working folder;
 *  - email: a message to exactly that set of recipients (To, Cc, Bcc), whatever its subject or text;
 *  - a message-level gate: that exact message (trimmed, case folded) at that risk level;
 *  - batch and revert confirmations: never remembered (`rememberable` returns false).
 * Anything that cannot be reduced to a safe target (a path with a `..` part, an empty target) is not remembered either.
 * Pure and browser-safe; the CLI owns one instance and resets it in `/clear`.
 */
import { ApprovalMemory, oneLine, scopeOfMessage as sharedScopeOfMessage } from '@buildaharness/runtime'
import type { PendingActionRecord } from './file-tools.js'

// The memory itself and the message scope are the shared `turn_guard` part; only the reading of Aielia's own staged records stays here.
export { ApprovalMemory }
export interface ApprovalScope { kind: 'write' | 'shell' | 'email' | 'message'; target: string }

/** The scope an approved staged action would be remembered under, or undefined when this kind of action is never remembered. */
export function scopeOfPendingAction(record: PendingActionRecord | undefined): ApprovalScope | undefined {
  if (!record) return undefined
  if (record.kind === 'write') {
    const path = record.path.replace(/\\/g, '/')
    if (path.split('/').includes('..')) return undefined
    const slash = path.lastIndexOf('/')
    return { kind: 'write', target: slash < 0 ? '.' : path.slice(0, slash) || '/' }
  }
  if (record.kind === 'shell') {
    if (!record.command.trim()) return undefined
    return { kind: 'shell', target: JSON.stringify([record.command, record.cwd]) }
  }
  if (record.kind === 'email') {
    const people = [record.to, record.cc, record.bcc]
      .flatMap((v) => (v ? v.split(',') : []))
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean)
    if (people.length === 0) return undefined
    return { kind: 'email', target: [...new Set(people)].sort().join(',') }
  }
  return undefined
}

/** The scope of a message-level gate: this exact message at this risk level. */
export const scopeOfMessage = (riskLevel: string, message: string): ApprovalScope | undefined => sharedScopeOfMessage(riskLevel, message) as ApprovalScope | undefined

/** The "don't ask again" choice as offered, saying what it covers. */
export function rememberLabel(scope: ApprovalScope): string {
  const start = "Yes, don't ask again this session for"
  if (scope.kind === 'write') return `${start} writes to any file ${scope.target === '.' ? "in the workspace's top folder" : `in the folder "${oneLine(scope.target)}"`}`
  if (scope.kind === 'shell') return `${start} this exact command in this folder`
  if (scope.kind === 'email') return `${start} any email to ${oneLine(scope.target.split(',').join(', '))} (whatever its subject or text)`
  return `${start} this exact request`
}
