// What Windows gives back from realpath (backslashes, sometimes a `\\?\` prefix) must not make a file inside the folder look outside it.
import { describe, expect, it, vi } from 'vitest'
import type { FsBackend } from '../memory/fs-backend'
import { assertRealPathInWorkspace, comparableRealPath, resolveInWorkspace, workspaceRelative, PathOutsideWorkspaceError } from './workspace-path'
import { fileWriteKind } from './approval-kinds'
import { fileLogStore } from './change-log-files'
import { listDocuments } from './documents'
import { exportPath } from './session-handlers'
import { parseCliArgs } from './command-handlers'
import { createLineDispatcher } from './turn-driver'
import { applyStagedRecord } from './chat-staged-apply'

/** A file system that answers as Windows does: it takes either slash and `realpath` answers with backslashes. */
function windowsFs(existing: Record<string, string>, opts: { prefix?: string; links?: Record<string, string> } = {}): FsBackend {
  const slashes = (p: string): string => p.replace(/\\/g, '/')
  return {
    readTextFile: async (p) => existing[slashes(p)],
    writeTextFile: async (p, c) => void (existing[slashes(p)] = c),
    removeFile: async () => {},
    mkdir: async () => {},
    readDir: async (d) => [...new Set(Object.keys(existing).filter((k) => k.startsWith(`${slashes(d)}/`)).map((k) => k.slice(slashes(d).length + 1).split('/')[0]!))],
    stat: async (p) => ({ isDirectory: existing[slashes(p)] === undefined, size: 1, mtimeMs: 0, ctimeMs: 0, mode: 0o644 }),
    realpath: async (p) => {
      const asked = slashes(p)
      const real = opts.links?.[asked] ?? asked
      if (!Object.keys(existing).some((k) => k === real || k.startsWith(`${real}/`))) throw new Error('ENOENT')
      return (opts.prefix ?? '') + real.replace(/\//g, '\\')
    },
  }
}

const ROOT = 'C:/Users/me/ws'
const files = () => ({ [`${ROOT}/a.txt`]: 'a', [`${ROOT}/sub/b.txt`]: 'b' })

describe.each([['plain', ''], ['verbatim prefix (desktop app)', '\\\\?\\']])('containment on Windows paths, %s', (_name, prefix) => {
  it('accepts existing files and folders inside the workspace', async () => {
    const fs = windowsFs(files(), { prefix })
    for (const path of ['a.txt', 'sub/b.txt', 'sub\\b.txt', 'sub', 'new.txt', '.']) {
      await expect(assertRealPathInWorkspace(fs, ROOT, resolveInWorkspace(ROOT, path))).resolves.toBeUndefined()
    }
  })

  it('refuses a link leading outside, to a sibling folder, or to another drive', async () => {
    for (const target of ['C:/Users/me/ws-other/x', 'C:/Users/me/x', 'D:/Users/me/ws/x']) {
      const fs = windowsFs({ ...files(), [target]: 'x' }, { prefix, links: { [`${ROOT}/link`]: target } })
      await expect(assertRealPathInWorkspace(fs, ROOT, `${ROOT}/link`)).rejects.toThrow(PathOutsideWorkspaceError)
    }
  })
})

describe('Windows path forms', () => {
  it('still refuses traversal, another drive, a network share and a root-relative path', () => {
    for (const path of ['..\\x', 'sub/../../x', 'D:\\x', '\\\\server\\share\\x', '\\Users\\me\\ws\\a.txt', 'C:\\Users\\me\\ws-other']) {
      expect(() => resolveInWorkspace(ROOT, path)).toThrow(PathOutsideWorkspaceError)
    }
  })

  it('keeps a network-share workspace on the share', () => {
    expect(resolveInWorkspace('\\\\server\\share\\ws', 'a.txt')).toBe('//server/share/ws/a.txt')
    expect(() => resolveInWorkspace('\\\\server\\share\\ws', '\\\\server\\other\\ws\\a')).toThrow(PathOutsideWorkspaceError)
    expect(comparableRealPath('\\\\?\\UNC\\server\\share\\ws')).toBe('//server/share/ws')
  })

  it('leaves a backslash alone in a path that is not a Windows one, where it is part of a name', () => {
    expect(comparableRealPath('/tmp/ws\\evil')).toBe('/tmp/ws\\evil')
  })

  it('names one file the same way with either slash', () => {
    expect(workspaceRelative('C:\\Users\\me\\ws', 'C:\\Users\\me\\ws\\sub\\b.txt')).toBe('sub/b.txt')
    expect(workspaceRelative(ROOT, 'sub\\b.txt')).toBe('sub/b.txt')
  })

  it('lists documents instead of taking every file for a link', async () => {
    const listed = await listDocuments({ fs: windowsFs({ [`${ROOT}/notes.md`]: 'n' }), root: ROOT })
    expect(listed.documents.map((d) => d.id)).toEqual(['notes.md'])
  })
})

describe('writing a file into a folder that is not there', () => {
  it('makes the folder, then writes', async () => {
    const made: string[] = []
    const written: Record<string, string> = {}
    const fs: FsBackend = {
      readTextFile: async () => undefined,
      writeTextFile: async (p, c) => {
        if (!made.some((d) => p.startsWith(`${d}/`))) throw new Error('ENOENT')
        written[p] = c
      },
      removeFile: async () => {},
      mkdir: async (d) => void made.push(d),
      readDir: async () => [],
    }
    const kind = fileWriteKind(fs, '/ws')
    const payload = { path: 'missing/deeper/x.txt', content: 'hi' }
    const preview = await kind.preview(payload)
    await kind.apply(payload, { basis: preview.basis } as never)
    expect(written).toEqual({ '/ws/missing/deeper/x.txt': 'hi' })
  })
})

describe('the undo log', () => {
  it('skips an entry that cannot be read instead of failing', async () => {
    const record = { actionId: 'ok', kind: 'write', at: '2026-01-01', status: 'applied', entries: [], notUndoable: [] }
    const fs = {
      readDir: async () => ['bad.json', 'ok.json'],
      readTextFile: async (p: string) => {
        if (p.endsWith('bad.json')) throw new Error('EACCES')
        return JSON.stringify(record)
      },
    } as unknown as FsBackend
    expect((await fileLogStore(fs, '.undo-log', { retain: 5 }).list()).map((r) => r.actionId)).toEqual(['ok'])
  })
})

describe('command line', () => {
  it('drops the quotes around a copied path', () => {
    const resolve = (_cwd: string, name: string): string => name
    expect(exportPath(['"C:\\a', 'b\\m.json"'], '/', () => 'd', resolve)).toBe('C:\\a b\\m.json')
    expect(exportPath(["'x.json'"], '/', () => 'd', resolve)).toBe('x.json')
    expect(exportPath(['"x.json'], '/', () => 'd', resolve)).toBe('"x.json')
  })

  it('does not ignore an unknown option, and never installs on one', () => {
    for (const argv of [['--bogus'], ['-x'], ['--Version'], ['update', '--bogus'], ['update', '--dry-run', 'x']]) {
      expect(parseCliArgs(argv).command).toBe('unknown')
    }
    expect(parseCliArgs(['update', '--dry-run'])).toEqual({ command: 'update', dryRun: true })
    expect(parseCliArgs(['update'])).toEqual({ command: 'update', dryRun: false })
    expect(parseCliArgs([])).toEqual({ command: 'repl' })
  })

  it('answers a line the surface knows is no command, without a turn', async () => {
    const said: string[] = []
    const handleTurn = vi.fn(async () => {})
    const dispatcher = createLineDispatcher({
      commands: {}, isQuit: () => false, endSession: async () => {}, say: (t) => said.push(t), close: () => {}, handleTurn,
      driver: { nextSteps: () => undefined, setNextSteps: () => {} }, goalGraphEnabled: () => true,
      steering: { enqueue: () => {}, poll: () => [] }, logQueuedMessage: () => {},
      unhandled: (m) => (m === '/nonsense' ? 'not a command' : undefined), enqueue: async () => {},
    })
    await dispatcher.dispatchOne('/nonsense')
    expect(said).toEqual(['not a command'])
    expect(handleTurn).not.toHaveBeenCalled()
    expect(dispatcher.isKnownCommand('/nonsense')).toBe(true)
  })
})

describe('an approved chat write into a folder that is not there', () => {
  it('makes the folder, then writes', async () => {
    const made: string[] = []
    const written: Record<string, string> = {}
    const fs = {
      readTextFile: async () => undefined,
      writeTextFile: async (p: string, c: string) => {
        if (!made.some((d) => p.startsWith(`${d}/`))) throw new Error('ENOENT')
        written[p] = c
      },
      mkdir: async (d: string) => void made.push(d),
    } as unknown as FsBackend
    const undo = { snapshotBeforeWrite: async () => ({ undoable: true, previousContent: null }), record: async () => {} }
    await applyStagedRecord({ undo } as never, fs, '/ws', 'id', { kind: 'write', path: 'missing/x.txt', content: 'hi' } as never)
    expect(written).toEqual({ '/ws/missing/x.txt': 'hi' })
  })
})
