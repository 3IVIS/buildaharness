// Desktop: the settings ask for shell commands and the person says no in the system dialog. The setting goes back off, and the screen says why.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'

const files = new Map<string, string>()
const asked: unknown[] = []

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  Channel: class { onmessage: (event: unknown) => void = () => {} },
  invoke: async (command: string, args?: { enabled?: boolean }) => {
    if (command === 'resolve_workspace_root') return { root: '/ws', chosen: false }
    if (command === 'set_shell_enabled') {
      asked.push(args?.enabled)
      return false
    }
    if (command === 'workspace_read_dir') return []
    return command.startsWith('keychain_has')
  },
}))
vi.mock('@tauri-apps/api/path', () => ({ appLocalDataDir: async () => '/data' }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '0.0.0' }))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async (path: string) => files.has(path),
  readTextFile: async (path: string) => files.get(path),
  writeTextFile: async (path: string, contents: string) => void files.set(path, contents),
  remove: async (path: string) => void files.delete(path),
  mkdir: async () => {},
  readDir: async () => [],
}))

const { App } = await import('./App')

const { FileSystemAdapter } = await import('@buildaharness/runtime')
const { createTauriFsBackend } = await import('./tauri-fs-backend')
const settings = new FileSystemAdapter({ backend: createTauriFsBackend(), baseDir: '/data', namespace: 'config' })

describe('App on desktop: shell commands declined', () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
  })

  it('says the person declined and keeps the setting off', async () => {
    localStorage.setItem('aielia.terms-accepted', '1')
    await settings.set('settings', { llmBackend: 'anthropic', enableShell: true })
    render(<App />)
    expect(await screen.findByText('You declined shell commands in the system dialog, so they stay off.', {}, { timeout: 10000 })).toBeInTheDocument()
    expect(asked).toEqual([true])
    await waitFor(async () => expect(await settings.get('settings')).toMatchObject({ enableShell: false }))
  }, 20000)
})
