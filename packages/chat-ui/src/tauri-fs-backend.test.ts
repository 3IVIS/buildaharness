// The desktop app's file access: a missing file is "nothing", not an error, and only files are listed. The Tauri plugin is replaced.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTauriFsBackend } from './tauri-fs-backend'

const fs = vi.hoisted(() => ({ exists: vi.fn(), mkdir: vi.fn(), readDir: vi.fn(), readTextFile: vi.fn(), remove: vi.fn(), writeTextFile: vi.fn() }))
vi.mock('@tauri-apps/plugin-fs', () => fs)

beforeEach(() => { vi.resetAllMocks() })

describe('createTauriFsBackend', () => {
  it('reads undefined for a missing file, without asking for its text', async () => {
    fs.exists.mockResolvedValue(false)
    expect(await createTauriFsBackend().readTextFile('/w/a')).toBeUndefined()
    expect(fs.readTextFile).not.toHaveBeenCalled()
    fs.exists.mockResolvedValue(true)
    fs.readTextFile.mockResolvedValue('x')
    expect(await createTauriFsBackend().readTextFile('/w/a')).toBe('x')
  })

  it('removes and makes only what needs it, with the parents of a new folder', async () => {
    const backend = createTauriFsBackend()
    fs.exists.mockResolvedValue(false)
    await backend.removeFile('/w/a')
    await backend.mkdir('/w/d/e')
    expect(fs.remove).not.toHaveBeenCalled()
    expect(fs.mkdir).toHaveBeenCalledWith('/w/d/e', { recursive: true })
    fs.exists.mockResolvedValue(true)
    fs.mkdir.mockClear()
    await backend.removeFile('/w/a')
    await backend.mkdir('/w/d/e')
    expect(fs.remove).toHaveBeenCalledWith('/w/a')
    expect(fs.mkdir).not.toHaveBeenCalled()
  })

  it('writes what it is given and lists files, not folders', async () => {
    const backend = createTauriFsBackend()
    await backend.writeTextFile('/w/a', 'body')
    expect(fs.writeTextFile).toHaveBeenCalledWith('/w/a', 'body')
    fs.readDir.mockResolvedValue([{ name: 'a', isFile: true }, { name: 'sub', isFile: false }])
    expect(await backend.readDir('/w')).toEqual(['a'])
  })
})
