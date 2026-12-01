import { describe, it, expect, vi, afterEach } from 'vitest'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))

const { tauriExecuteShellCommand } = await import('./tauri-shell-executor.js')

afterEach(() => {
  vi.clearAllMocks()
})

describe('tauriExecuteShellCommand', () => {
  it('invokes run_shell_command and maps the outcome', async () => {
    invokeMock.mockResolvedValue({ output: 'ok', exit_code: 0, timed_out: false })
    expect(await tauriExecuteShellCommand('ls', '/ws', { timeoutMs: 1000 })).toEqual({ output: 'ok', exitCode: 0, timedOut: false })
    expect(invokeMock).toHaveBeenCalledWith('run_shell_command', { command: 'ls', cwd: '/ws', timeoutMs: 1000 })
  })

  it('rejects with an Error carrying the reason the host gave, so the staged action stays pending', async () => {
    invokeMock.mockRejectedValue('The command was not run: it was declined in the system dialog.')
    await expect(tauriExecuteShellCommand('ls', '/ws')).rejects.toEqual(new Error('The command was not run: it was declined in the system dialog.'))
  })
})
