import { describe, it, expect } from 'vitest'
import { mkdtemp, mkdir, writeFile, symlink, realpath, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveInWorkspace as sharedResolve, assertRealPathInWorkspace as sharedAssert, type FsBackend } from '@buildaharness/runtime'
// @ts-expect-error: plain ESM script, no .d.ts.
import { resolveInWorkspace as copyResolve, assertRealPathInWorkspace as copyAssert } from './file-tools-mcp-server.mjs'

/**
 * The MCP server is plain Node ESM spawned directly, so it cannot import the shared workspace path guard
 * (packages/runtime/src/parts/workspace-path.ts) and carries its own copy. Bundling it in would need a new
 * published runtime entry point, so instead this table runs the same cases against both and fails if they differ.
 */
const outcome = (f: () => string): string => { try { return f() } catch (e) { return `throws:${(e as Error).name}` } }

describe('MCP server path guard equals the shared one', () => {
  const cases: [string, string][] = [
    ['/ws', 'a.txt'], ['/ws', './a/./b.txt'], ['/ws', 'a/../b.txt'], ['/ws', '../x'], ['/ws', 'a/../../x'], ['/ws', '/ws/a'], ['/ws', '/ws'],
    ['/ws', '/ws2/a'], ['/ws', '/etc/passwd'], ['/ws', '..\\..\\etc\\passwd'], ['/ws', 'sub\\..\\..\\x'], ['/ws', 'C:\\Windows\\x'], ['/ws', 'a\\b.txt'],
    ['/ws', ''], ['/ws', '.'], ['/ws/', 'a'], ['/ws//deep/', 'a//b'], ['/ws', 'a/b/../../..'], ['/ws', '/ws/../ws/a'], ['C:\\ws', 'a'], ['C:\\ws', 'D:\\a'], ['C:/ws', '..\\a'],
  ]
  it.each(cases)('resolve %s + %s', (root, req) => {
    expect(outcome(() => copyResolve(root, req))).toBe(outcome(() => sharedResolve(root, req)))
  })

  it('symlink checks agree: a link out of the workspace, a link inside, a dangling link, a missing child', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'pathparity-')))
    try {
      const root = join(base, 'ws'), outside = join(base, 'out')
      await mkdir(root); await mkdir(outside); await mkdir(join(root, 'real'))
      await writeFile(join(outside, 'secret.txt'), 's')
      await symlink(outside, join(root, 'escape'))
      await symlink(join(root, 'real'), join(root, 'inside'))
      await symlink(join(base, 'nowhere'), join(root, 'dangling'))
      const backend: FsBackend = {
        readTextFile: async () => undefined, writeTextFile: async () => {}, removeFile: async () => {}, mkdir: async () => {},
        readDir: (p) => readdir(p), realpath: (p) => realpath(p),
      }
      const run = async (f: () => Promise<void>): Promise<string> => f().then(() => 'ok', (e: Error) => `throws:${e.name}`)
      for (const rel of ['real/a.txt', 'inside/a.txt', 'escape/secret.txt', 'escape/new.txt', 'dangling', 'dangling/x', 'missing/deeper/x', '.']) {
        const p = join(root, rel)
        expect(await run(() => copyAssert(root, p)), rel).toBe(await run(() => sharedAssert(backend, root, p)))
      }
      expect(await run(() => copyAssert(root, join(root, 'escape/secret.txt')))).toBe('throws:PathOutsideWorkspaceError')
      expect(await run(() => copyAssert(root, join(root, 'inside/a.txt')))).toBe('ok')
    } finally { await rm(base, { recursive: true, force: true }) }
  })
})
