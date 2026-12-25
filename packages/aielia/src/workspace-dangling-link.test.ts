// @vitest-environment node
// A link inside the workspace that points at a file which does not exist yet must not count as inside it.
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertRealPathInWorkspace } from './file-tools.js'
import { assertRealPathInWorkspace as shared } from '../../runtime/src/parts/workspace-path.js'
import { nodeFsBackend as createNodeFsBackend } from '@buildaharness/app-node'
// @ts-expect-error -- plain .mjs server script without type declarations
import { assertRealPathInWorkspace as mcp } from './file-tools-mcp-server.mjs'

describe.each([
  ['file-tools', assertRealPathInWorkspace],
  ['shared part', shared],
  ['file-tools-mcp-server', ((_backend, root, path) => (mcp as (r: string, p: string) => Promise<void>)(root, path)) as typeof shared],
])('%s: links in the workspace', (_name, check) => {
  let base = ''
  let root = ''
  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'ws-')))
    root = join(base, 'workspace')
    await mkdir(join(root, 'sub'), { recursive: true })
    await mkdir(join(base, 'outside'))
  })
  afterEach(async () => { await rm(base, { recursive: true, force: true }) })
  const run = (path: string) => check(createNodeFsBackend(), root, join(root, path))

  it.each([
    ['a link to a missing file outside', 'out.txt', 'out.txt'],
    ['a link to a missing folder outside, written through', 'dir', 'dir/new.txt'],
    ['a link to a missing target in a subfolder', 'sub/out.txt', 'sub/out.txt'],
  ])('refuses %s', async (_case, link, path) => {
    await symlink(join(base, 'outside', 'missing'), join(root, link))
    await expect(run(path)).rejects.toThrow(/outside the workspace/)
  })

  it('refuses a link to an existing file outside', async () => {
    await writeFile(join(base, 'outside', 'there'), 'x')
    await symlink(join(base, 'outside', 'there'), join(root, 'in.txt'))
    await expect(run('in.txt')).rejects.toThrow(/outside the workspace/)
  })

  it('allows new files and folders, existing files, and links that stay inside', async () => {
    await writeFile(join(root, 'a.txt'), 'a')
    await symlink(join(root, 'a.txt'), join(root, 'b.txt'))
    for (const path of ['a.txt', 'b.txt', 'new.txt', 'sub/new.txt', 'deep/er/new.txt']) await expect(run(path)).resolves.toBeUndefined()
    expect(await readFile(join(root, 'b.txt'), 'utf8')).toBe('a')
    expect(await readdir(join(base, 'outside'))).toEqual([])
  })
})
