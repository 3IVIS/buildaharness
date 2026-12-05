import { describe, expect, it } from 'vitest'
import { consolidationOutcome, sessionKnowsFile } from './assistant-assembly-support'

const rel = (p: string) => p.replace(/^\/w\//, '')
describe('sessionKnowsFile', () => {
  it('knows a file the session read or wrote, by workspace-relative path', () => {
    expect(sessionKnowsFile({ sourcesRead: ['read_file: /w/a.ts'], appliedActions: [], relative: 'a.ts', relativeOf: rel })).toBe(true)
    expect(sessionKnowsFile({ sourcesRead: [], appliedActions: ['wrote /w/b.ts'], relative: 'b.ts', relativeOf: rel })).toBe(true)
  })
  it('does not know a file only listed or run, nor a different one', () => {
    expect(sessionKnowsFile({ sourcesRead: ['list_directory: /w/a.ts'], appliedActions: ['ran /w/a.ts'], relative: 'a.ts', relativeOf: rel })).toBe(false)
    expect(sessionKnowsFile({ sourcesRead: ['read_file: /w/a.ts'], appliedActions: [], relative: 'c.ts', relativeOf: rel })).toBe(false)
  })
})
describe('consolidationOutcome', () => {
  const wording = { disabled: 'D', needsAuditLog: 'N', failed: 'F', none: 'Z', staged: (n: number) => `S${n}` }
  it('says why a run that did not happen changed nothing, without counting', async () => {
    let counted = false
    const count = async () => { counted = true; return 1 }
    for (const [s, m] of [['disabled', 'D'], ['needs_audit_log', 'N'], ['failed', 'F']] as const) expect(await consolidationOutcome(s, count, wording)).toEqual({ status: 'nothing_to_do', message: m })
    expect(counted).toBe(false)
  })
  it('counts what a finished run staged', async () => {
    expect(await consolidationOutcome('ok', async () => 0, wording)).toEqual({ status: 'nothing_to_do', message: 'Z' })
    expect(await consolidationOutcome('ok', async () => 2, wording)).toEqual({ status: 'done', message: 'S2' })
  })
})
