import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke, exists, fs } = vi.hoisted(() => ({
  invoke: vi.fn(),
  exists: vi.fn(async () => true),
  fs: { writeTextFile: vi.fn(), rename: vi.fn(), remove: vi.fn(), mkdir: vi.fn(), readTextFile: vi.fn(), readDir: vi.fn() },
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/plugin-fs', () => ({ exists, ...fs }))

import { createTauriRoutineFiles } from './tauri-routine-files'

describe('the desktop routine files', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('change the folder only through the host commands, which can ask the person', async () => {
    invoke.mockResolvedValue(true)
    const files = createTauriRoutineFiles()
    await files.writeTextFile('/r/a', 'x')
    expect(await files.createTextFile('/r/lock', 'y')).toBe(true)
    await files.rename!('/r/a', '/r/b')
    await files.removeFile('/r/b')
    exists.mockResolvedValueOnce(false)
    await files.mkdir('/r/d')
    expect(invoke.mock.calls).toEqual([
      ['routines_write_file', { path: '/r/a', contents: 'x', createNew: false }],
      ['routines_write_file', { path: '/r/lock', contents: 'y', createNew: true }],
      ['routines_rename_file', { from: '/r/a', to: '/r/b' }],
      ['routines_remove_file', { path: '/r/b' }],
      ['routines_make_dir', { path: '/r/d' }],
    ])
    for (const write of [fs.writeTextFile, fs.rename, fs.remove, fs.mkdir]) expect(write).not.toHaveBeenCalled()
  })

  it('passes a refusal on', async () => {
    invoke.mockRejectedValue('declined')
    await expect(createTauriRoutineFiles().rename!('/r/a', '/r/b')).rejects.toBe('declined')
  })
})
