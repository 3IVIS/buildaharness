import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { parseAudit } from './audit'
import { AuditSurface } from './AuditSurface'

afterEach(cleanup)

const line = (o: Record<string, unknown>) => JSON.stringify({ at: '2026-12-17T10:00:00.000Z', id: 'x', agent: 'a1', input: '{}', reason: 'r', ...o })
const FILE = [
  line({ id: '1', tool: 'read_file', verdict: 'allow', decision: 'allow' }),
  line({ id: '2', tool: 'write_file', verdict: 'ask', decision: 'allow', reason: 'approved by the person' }),
  line({ id: '3', tool: 'write_file', verdict: 'ask', decision: 'deny', reason: 'declined by the person, or not answered' }),
  line({ id: '4', tool: 'run_shell', verdict: 'deny', decision: 'deny' }),
  'not json',
  '{"tool":"x"}',
].join('\n')

describe('parseAudit', () => {
  it('counts calls, decisions and asks, per tool, and counts what is not an entry instead of guessing', () => {
    const s = parseAudit(FILE)
    expect(s).toMatchObject({ skipped: 2, allowed: 2, denied: 2, asked: 2, approved: 1 })
    expect(s.rows).toHaveLength(4)
    expect(s.byTool[0]).toEqual({ tool: 'write_file', calls: 2, allowed: 1, denied: 1 })
  })
})

describe('the audit view', () => {
  it('reads a file from the disk and shows the totals, the tools and every call', async () => {
    render(<AuditSurface />)
    fireEvent.change(screen.getByLabelText('Open an audit file'), { target: { files: [new File([FILE], 'audit.jsonl')] } })
    await waitFor(() => expect(screen.getByLabelText('Totals').textContent).toContain('4 calls: 2 allowed, 2 denied'), { timeout: 5000 })
    expect(screen.getByLabelText('Totals').textContent).toContain('2 lines were not audit entries')
    expect(screen.getByLabelText('By tool').textContent).toContain('write_file')
    expect(screen.getByLabelText('Every call').textContent).toContain('a1 → run_shell: deny')
  })
})
