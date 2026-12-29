// @vitest-environment node
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nodeFsBackend } from './fs-backend.js'

describe.skipIf(process.platform === 'win32')('nodeFsBackend file permissions', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fs-backend-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
  const mode = async (path: string) => (await stat(path)).mode & 0o777

  it('writes state files and directories as owner-only, tightening existing ones', async () => {
    const root = join(dir, 'state')
    const backend = nodeFsBackend({ privateRoots: [root] })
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
    const backend = nodeFsBackend({ privateRoots: [join(dir, 'state')] })
    await mkdir(join(dir, 'state-other'))
    const file = join(dir, 'state-other', 'doc.txt')
    await writeFile(file, 'x')
    await chmod(file, 0o664)
    await backend.writeTextFile(file, 'y')
    expect(await mode(file)).toBe(0o664)
  })
})

describe.skipIf(process.platform === 'win32')('nodeFsBackend stat and chmod', () => {
  it('reports the permissions and times a snapshot compares, and sets permissions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fs-backend-'))
    try {
      const file = join(dir, 'f')
      await writeFile(file, 'x')
      const backend = nodeFsBackend({ privateRoots: [] })
      await backend.chmod!(file, 0o600)
      const info = await backend.stat!(file)
      expect(info).toMatchObject({ isDirectory: false, size: 1, mode: 0o600 })
      expect(info!.mtimeMs).toBeGreaterThan(0)
      expect(info!.ctimeMs).toBeGreaterThan(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe.skipIf(process.platform === 'win32')('a named pipe', () => {
  it('is refused instead of waited on', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fifo-'))
    execFileSync('mkfifo', [join(dir, 'pipe')])
    await expect(nodeFsBackend().readTextFile(join(dir, 'pipe'))).rejects.toThrow('not an ordinary file')
    await rm(dir, { recursive: true, force: true })
  }, 5000)
})
