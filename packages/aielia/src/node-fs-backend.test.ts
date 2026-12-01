import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNodeFsBackend } from './node-fs-backend.js'

describe.skipIf(process.platform === 'win32')('createNodeFsBackend file permissions', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fs-backend-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
  const mode = async (path: string) => (await stat(path)).mode & 0o777

  it('writes state files and directories as owner-only, tightening existing ones', async () => {
    const root = join(dir, 'state')
    const backend = createNodeFsBackend({ privateRoots: [root] })
    const sub = join(root, 'transcripts')
    await backend.mkdir(sub)
    expect(await mode(sub)).toBe(0o700)
    await backend.writeTextFile(join(sub, 'a.json'), '{}')
    expect(await mode(join(sub, 'a.json'))).toBe(0o600)
    await chmod(join(sub, 'a.json'), 0o644)
    await chmod(sub, 0o755)
    await backend.mkdir(sub)
    await backend.writeTextFile(join(sub, 'a.json'), '{}')
    expect(await mode(sub)).toBe(0o700)
    expect(await mode(join(sub, 'a.json'))).toBe(0o600)
  })

  it('leaves the permissions of files elsewhere (workspace files) alone', async () => {
    const backend = createNodeFsBackend({ privateRoots: [join(dir, 'state')] })
    await mkdir(join(dir, 'state-other'))
    const file = join(dir, 'state-other', 'doc.txt')
    await writeFile(file, 'x')
    await chmod(file, 0o664)
    await backend.writeTextFile(file, 'y')
    expect(await mode(file)).toBe(0o664)
  })
})
