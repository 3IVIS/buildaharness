import { describe, it, expect, vi, afterEach } from 'vitest'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))

const { resolveWorkspaceRoot, chooseWorkspaceDirectory, syncShellEnabled } = await import('./tauri-host-settings.js')

afterEach(() => {
  vi.clearAllMocks()
})

describe('tauri host settings', () => {
  it('passes the stored workspace folder to the host and returns what is in force', async () => {
    invokeMock.mockResolvedValue({ root: '/dev', chosen: false })
    expect(await resolveWorkspaceRoot('/old')).toEqual({ root: '/dev', chosen: false })
    await resolveWorkspaceRoot(undefined)
    expect(invokeMock.mock.calls).toEqual([
      ['resolve_workspace_root', { requested: '/old' }],
      ['resolve_workspace_root', { requested: null }],
    ])
  })

  it('picks a workspace folder and syncs the shell setting', async () => {
    invokeMock.mockResolvedValueOnce('/picked').mockResolvedValueOnce(false)
    expect(await chooseWorkspaceDirectory()).toBe('/picked')
    expect(await syncShellEnabled(true)).toBe(false)
    expect(invokeMock.mock.calls).toEqual([['choose_workspace_directory'], ['set_shell_enabled', { enabled: true }]])
  })
})
