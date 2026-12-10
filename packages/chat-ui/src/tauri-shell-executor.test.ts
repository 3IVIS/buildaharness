import { describe, it, expect, vi, afterEach } from 'vitest'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))

const { tauriExecuteShellCommand } = await import('./tauri-shell-executor.js')

afterEach(() => {
  vi.clearAllMocks()
})

describe('tauriExecuteShellCommand', () => {
  it('stages the command, runs it by id and maps the outcome', async () => {
    invokeMock.mockImplementation((command: string) => Promise.resolve(command === 'stage_action' ? 'a1' : { output: 'ok', exit_code: 0, timed_out: false }))
    expect(await tauriExecuteShellCommand('ls', '/ws', { timeoutMs: 1000 })).toEqual({ output: 'ok', exitCode: 0, timedOut: false })
    expect(invokeMock).toHaveBeenCalledWith('stage_action', { action: { kind: 'shell', command: 'ls', cwd: '/ws' } })
    expect(invokeMock).toHaveBeenCalledWith('execute_action', { id: 'a1', timeoutMs: 1000 })
  })

  it('rejects with an Error carrying the reason the host gave, so the staged action stays pending', async () => {
    invokeMock.mockRejectedValue('The command was not run: it was declined in the system dialog.')
    await expect(tauriExecuteShellCommand('ls', '/ws')).rejects.toEqual(new Error('The command was not run: it was declined in the system dialog.'))
  })
})
