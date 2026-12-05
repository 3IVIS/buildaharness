import { describe, it, expect, vi, afterEach } from 'vitest'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))

const { createTauriWorkspaceFsBackend } = await import('./tauri-workspace-fs-backend.js')

afterEach(() => {
  vi.clearAllMocks()
})

describe('createTauriWorkspaceFsBackend', () => {
  it('readTextFile invokes workspace_read_text_file with the path only (the host holds the workspace folder)', async () => {
    invokeMock.mockResolvedValue('hello world')
    const backend = createTauriWorkspaceFsBackend()

    const result = await backend.readTextFile('notes.txt')

    expect(result).toBe('hello world')
    expect(invokeMock).toHaveBeenCalledWith('workspace_read_text_file', { path: 'notes.txt' })
  })

  it('readTextFile resolves undefined (not null) when the Rust side returns null for a missing file', async () => {
    invokeMock.mockResolvedValue(null)
    const backend = createTauriWorkspaceFsBackend()

    expect(await backend.readTextFile('missing.txt')).toBeUndefined()
  })

  it('writeTextFile invokes workspace_write_text_file with contents', async () => {
    invokeMock.mockResolvedValue(undefined)
    const backend = createTauriWorkspaceFsBackend()

    await backend.writeTextFile('notes.txt', 'new content')

    expect(invokeMock).toHaveBeenCalledWith('workspace_write_text_file', {
      path: 'notes.txt',
      contents: 'new content',
    })
  })

  it('removeFile invokes workspace_remove_file', async () => {
    const backend = createTauriWorkspaceFsBackend()
    await backend.removeFile('notes.txt')
    expect(invokeMock).toHaveBeenCalledWith('workspace_remove_file', { path: 'notes.txt' })
  })

  it('mkdir invokes workspace_mkdir', async () => {
    const backend = createTauriWorkspaceFsBackend()
    await backend.mkdir('.pending-actions')
    expect(invokeMock).toHaveBeenCalledWith('workspace_mkdir', { path: '.pending-actions' })
  })

  it('readDir invokes workspace_read_dir and returns the file name list', async () => {
    invokeMock.mockResolvedValue(['a.txt', 'b.txt'])
    const backend = createTauriWorkspaceFsBackend()

    const result = await backend.readDir('.')

    expect(result).toEqual(['a.txt', 'b.txt'])
    expect(invokeMock).toHaveBeenCalledWith('workspace_read_dir', { path: '.' })
  })

  it('realpath invokes workspace_realpath and returns the resolved path', async () => {
    invokeMock.mockResolvedValue('/Users/alice/project/notes.txt')
    const backend = createTauriWorkspaceFsBackend()

    const result = await backend.realpath?.('notes.txt')

    expect(result).toBe('/Users/alice/project/notes.txt')
    expect(invokeMock).toHaveBeenCalledWith('workspace_realpath', { path: 'notes.txt' })
  })
})

describe('createTauriWorkspaceFsBackend over a picked folder', () => {
  it('reads and lists through the picked_folder commands', async () => {
    const backend = createTauriWorkspaceFsBackend('/picked')
    invokeMock.mockResolvedValueOnce(null)
    expect(await backend.readTextFile('/picked/a.txt')).toBeUndefined()
    invokeMock.mockResolvedValueOnce([{ name: 'a.txt', directory: false }, { name: 'sub', directory: true }])
    expect(await backend.readDir('/picked')).toEqual(['a.txt'])
    expect(invokeMock.mock.calls).toEqual([
      ['picked_folder_read_text_file', { folder: '/picked', path: '/picked/a.txt' }],
      ['picked_folder_list_dir', { folder: '/picked', path: '/picked' }],
    ])
  })

  it('refuses to write, remove or create', async () => {
    const backend = createTauriWorkspaceFsBackend('/picked')
    await expect(backend.writeTextFile('/picked/a', 'x')).rejects.toThrow('only be read')
    await expect(backend.removeFile('/picked/a')).rejects.toThrow('only be read')
    await expect(backend.mkdir('/picked/d')).rejects.toThrow('only be read')
    expect(invokeMock).not.toHaveBeenCalled()
  })
})
