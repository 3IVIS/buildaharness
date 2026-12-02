import { describe, it, expect, vi } from 'vitest'
import { checkCommand, checkDirectoryExists, checkDirectoryWritable, checkHttpHealth, doctorStatus, formatDoctorReport, runDoctor, summarizeDoctor } from './doctor'

describe('doctor report', () => {
  it('renders pass, fail and warn lines; a passing check hides its detail', () => {
    const text = formatDoctorReport([
      { label: 'a', ok: true, detail: 'hidden' },
      { label: 'b', ok: false, detail: 'not found' },
      { label: 'c', ok: false },
      { label: 'd', ok: true, warn: true, detail: 'old' },
    ])
    expect(text).toBe('  ✓ a\n  ✗ b — not found\n  ✗ c\n  ! d — old')
    expect(formatDoctorReport([])).toBe('')
  })
  it('summarises', () => {
    const checks = [{ label: 'a', ok: true }, { label: 'b', ok: true, warn: true }, { label: 'c', ok: false }]
    expect(checks.map(doctorStatus)).toEqual(['pass', 'warn', 'fail'])
    expect(summarizeDoctor(checks)).toEqual({ pass: 1, warn: 1, fail: 1, ok: false })
  })
})

describe('runDoctor', () => {
  it('runs in order, flattens, and turns a throw into a failure', async () => {
    const out = await runDoctor([
      { label: 'one', run: () => ({ label: 'one', ok: true }) },
      { label: 'many', run: async () => [{ label: 'm1', ok: true }, { label: 'm2', ok: false, detail: 'x' }] },
      { label: 'boom', run: () => { throw new Error('bad') } },
    ])
    expect(out.map((c) => c.label)).toEqual(['one', 'm1', 'm2', 'boom'])
    expect(out[3]).toEqual({ label: 'boom', ok: false, detail: 'bad' })
  })
})

describe('checks over ports', () => {
  it('http health', async () => {
    const ok = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'ok' })))
    expect(await checkHttpHealth('http://h', { fetch: ok, display: 'http://masked' })).toEqual({ label: 'proxy reachable (http://masked/health)', ok: true })
    expect((await checkHttpHealth('http://h', { fetch: vi.fn().mockResolvedValue(new Response(null, { status: 500 })) })).detail).toBe('HTTP 500')
    expect((await checkHttpHealth('http://h', { fetch: vi.fn().mockResolvedValue(new Response('{}')) })).detail).toBe('unexpected response body')
    expect((await checkHttpHealth('http://h', { fetch: vi.fn().mockRejectedValue(new Error('down')) })).detail).toBe('down')
  })
  it('command probe', async () => {
    expect((await checkCommand('c', async () => ({ status: 'ok' }))).ok).toBe(true)
    expect((await checkCommand('c', async () => ({ status: 'exit', code: 2 }))).detail).toBe('exited with code 2')
    expect((await checkCommand('c', async () => ({ status: 'timeout' }))).detail).toBe('timed out')
    expect((await checkCommand('c', async () => ({ status: 'not_found' }))).detail).toBe('not found')
  })
  it('directory checks', async () => {
    expect((await checkDirectoryExists('d', async () => 'other')).detail).toBe('not a directory')
    expect((await checkDirectoryExists('d', async () => { throw new Error('x') })).detail).toBe('not found')
    const calls: string[] = []
    const backend = { mkdir: async (p: string) => void calls.push(`mkdir ${p}`), writeTextFile: async (p: string) => void calls.push(`write ${p}`), removeFile: async (p: string) => void calls.push(`rm ${p}`) }
    expect(await checkDirectoryWritable('w', backend, '/d', (d, n) => `${d}/${n}`)).toEqual({ label: 'w', ok: true })
    expect(calls).toEqual(['mkdir /d', 'write /d/.doctor-check', 'rm /d/.doctor-check'])
  })
})
