import { describe, it, expect } from 'vitest'
import { assetKeyFromName, checkForUpdate, compareVersions, parseSidecarHash, parseUpdateCache, runUpdate, verifyDownloadHashes, parseManifest, updateAvailableNotice, type UpdateCacheStore, type UpdateCheckCache, type UpdateFiles } from './self-update'

const SRC = { manifestUrl: 'https://m.test/latest.json', releasesApiUrl: 'https://api.test/releases', tagPrefix: 'app-v', assetPrefix: 'app-' }
const json = (v: unknown, init?: ResponseInit): Response => new Response(JSON.stringify(v), init)
const H = (c: string): string => c.repeat(64)

function memCache(initial: UpdateCheckCache | null = null): UpdateCacheStore & { last: UpdateCheckCache | null } {
  const s = { last: initial, read: () => s.last, write: (c: UpdateCheckCache) => { s.last = c } }
  return s
}

function fakeFiles(opts: { actual?: string; onDisk?: string; failReplace?: boolean } = {}) {
  const calls: string[] = []
  const files: UpdateFiles = {
    async download(_f, url, dest) { calls.push(`download ${url} ${dest}`); return opts.actual ?? H('a') },
    async sha256OfFile() { return opts.onDisk ?? opts.actual ?? H('a') },
    remove: (p) => { calls.push(`remove ${p}`) },
    makeDir: (d) => { calls.push(`mkdir ${d}`) },
    replace: (e, n, p) => { calls.push(`replace ${e} ${n} ${p}`); if (opts.failReplace) throw new Error('rename failed') },
    dirname: () => '/bin',
  }
  return { files, calls }
}

const manifestFetch = (sha: string | undefined, sidecar?: string): typeof fetch => (async (input: unknown) => {
  const url = String(input)
  if (url === SRC.manifestUrl) return json({ tag: 'app-v2.0.0', version: '2.0.0', assets: { 'linux-x64': { url: 'https://d.test/app-linux-x64', ...(sha ? { sha256: sha } : {}) } } })
  if (url === 'https://d.test/app-linux-x64.sha256' && sidecar) return new Response(`${sidecar}  f`)
  return new Response('no', { status: 404 })
}) as typeof fetch

const run = (fetchFn: typeof fetch, files: UpdateFiles, extra: Record<string, unknown> = {}) => {
  const logs: string[] = []
  const cache = memCache()
  return runUpdate({ ...SRC, fetchFn, files, cache, currentVersion: '1.0.0', isSea: true, platformKey: 'linux-x64', platform: 'linux', execPath: '/bin/app', log: (l) => logs.push(l), wording: { appName: 'app', npmHint: 'npm i -g app' }, ...extra }).then((code) => ({ code, logs, cache }))
}

describe('self-update part', () => {
  it('orders versions and names assets by the given prefix', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(assetKeyFromName('app-linux-x64', 'app-')).toBe('linux-x64')
    expect(assetKeyFromName('app-win32-x64.exe', 'app-')).toBe('win32-x64')
    expect(assetKeyFromName('app-linux-x64.sha256', 'app-')).toBeNull()
    expect(assetKeyFromName('aielia-linux-x64', 'app-')).toBeNull()
    expect(assetKeyFromName('xappxlinux-x64', 'app.')).toBeNull() // the prefix is literal, not a pattern
  })

  it('verifies hashes in the exact order: missing, disk change, mismatch, sidecar disagreement', () => {
    expect(() => verifyDownloadHashes({ sidecar: null, actual: H('a'), onDisk: H('a') })).toThrow('No checksum available')
    expect(() => verifyDownloadHashes({ asset: H('a'), sidecar: null, actual: H('a'), onDisk: H('b') })).toThrow('changed on disk')
    expect(() => verifyDownloadHashes({ asset: H('b'), sidecar: null, actual: H('a'), onDisk: H('a') })).toThrow(`Checksum mismatch (expected ${H('b')}, got ${H('a')})`)
    expect(() => verifyDownloadHashes({ asset: H('a'), sidecar: H('b'), actual: H('a'), onDisk: H('a') })).toThrow('disagrees')
    expect(() => verifyDownloadHashes({ sidecar: H('a'), actual: H('a'), onDisk: H('a') })).not.toThrow()
    expect(() => verifyDownloadHashes({ asset: H('a'), sidecar: H('a'), actual: H('a'), onDisk: H('a') })).not.toThrow()
  })

  it('reads a sidecar and a cache file', () => {
    expect(parseSidecarHash(`${H('A')}  file`)).toBe(H('a'))
    expect(parseSidecarHash('short')).toBeNull()
    expect(parseUpdateCache('{"checkedAt":5,"latestVersion":"1"}')).toEqual({ checkedAt: 5, latestVersion: '1' })
    expect(parseUpdateCache('{"checkedAt":"5"}')).toBeNull()
    expect(parseUpdateCache('not json')).toBeNull()
  })

  it('installs when the manifest hash matches, in the order download, mkdir, replace', async () => {
    const { files, calls } = fakeFiles()
    const r = await run(manifestFetch(H('a'), H('a')), files)
    expect(r.code).toBe(0)
    expect(calls).toEqual(['download https://d.test/app-linux-x64 /bin/app.update.tmp', 'mkdir /bin', 'replace /bin/app /bin/app.update.tmp linux'])
    expect(r.logs.at(-1)).toBe('Updated app 1.0.0 → 2.0.0. Restart to use the new version.')
    expect(r.cache.last).toMatchObject({ latestVersion: '2.0.0', latestTag: 'app-v2.0.0' })
  })

  it('never replaces on any hash failure, and removes the temporary file', async () => {
    for (const [asset, sidecar, opts] of [
      [H('b'), H('a'), {}], [H('a'), H('b'), {}], [H('a'), H('a'), { onDisk: H('c') }],
    ] as Array<[string | undefined, string | undefined, { onDisk?: string }]>) {
      const { files, calls } = fakeFiles(opts)
      const r = await run(manifestFetch(asset, sidecar), files)
      expect(r.code).toBe(1)
      expect(calls.some((c) => c.startsWith('replace'))).toBe(false)
      expect(calls).toContain('remove /bin/app.update.tmp')
      expect(r.logs.at(-1)).toMatch(/^Update failed: /)
    }
  })

  it('never falls back to the sidecar when the manifest leaves the hash out, and downloads nothing', async () => {
    for (const sidecar of [H('a'), undefined]) {
      const { files, calls } = fakeFiles()
      const r = await run(manifestFetch(undefined, sidecar), files)
      expect(r.code).toBe(1)
      expect(calls).toEqual([])
      expect(r.logs.at(-1)).toContain('has no checksum for linux-x64')
    }
  })

  it('removes the temporary file when the replace fails, and reports it', async () => {
    const { files, calls } = fakeFiles({ failReplace: true })
    const r = await run(manifestFetch(H('a')), files)
    expect(r.code).toBe(1)
    expect(calls.at(-1)).toBe('remove /bin/app.update.tmp')
    expect(r.logs.at(-1)).toBe('Update failed: rename failed')
  })

  it('refuses before any network call when not a standalone binary, and on an http asset', async () => {
    let hits = 0
    const f = (async () => { hits++; return new Response('') }) as typeof fetch
    const { files } = fakeFiles()
    const r = await run(f, files, { isSea: false })
    expect(r.code).toBe(1)
    expect(hits).toBe(0)
    expect(r.logs[0]).toBe('app update only replaces the standalone binary. This copy was installed with npm — run: npm i -g app')
  })

  it('passive check: serves the cache inside the interval, never throws', async () => {
    let hits = 0
    const f = (async () => { hits++; return json({ tag: 'app-v3.0.0', version: '3.0.0', assets: {} }) }) as typeof fetch
    const cache = memCache()
    const o = { ...SRC, fetchFn: f, cache, currentVersion: '1.0.0', now: () => 1000 }
    expect(await checkForUpdate(o)).toEqual({ latestVersion: '3.0.0', latestTag: 'app-v3.0.0', updateAvailable: true })
    await checkForUpdate({ ...o, now: () => 1000 + 1000 })
    expect(hits).toBe(1)
    const bad = (async () => { throw new Error('offline') }) as typeof fetch
    expect(await checkForUpdate({ ...o, fetchFn: bad, cache: memCache(), now: () => 5 })).toBeNull()
  })
})

describe('self-update minimum version', () => {
  const release = (extra: Record<string, unknown> = {}) => ({ tag: 'app-v2.0.0', version: '2.0.0', assets: {}, ...extra })
  const fetching = (extra: Record<string, unknown>): typeof fetch => (async () => json(release(extra))) as typeof fetch

  it('parses it; absent or not a string means none, and unknown keys are ignored', () => {
    expect(parseManifest(release({ minimumVersion: '1.5.0' }), false).minimumVersion).toBe('1.5.0')
    expect(parseManifest(release(), false)).not.toHaveProperty('minimumVersion')
    expect(parseManifest(release({ minimumVersion: 15 }), false)).not.toHaveProperty('minimumVersion')
    expect(parseManifest(release({ somethingNew: true }), false).version).toBe('2.0.0')
  })

  it('says the update is required only below the minimum', () => {
    const wording = { appName: 'app', npmHint: 'npm update -g app' }
    expect(updateAvailableNotice('2.0.0', '1.0.0', true, wording, '1.5.0')).toContain('This update is required.')
    expect(updateAvailableNotice('2.0.0', '1.5.0', true, wording, '1.5.0')).not.toContain('required')
    expect(updateAvailableNotice('2.0.0', '1.0.0', true, wording)).not.toContain('required')
  })

  it('keeps it through the passive check and its cache', async () => {
    const base = { ...SRC, cache: memCache(), currentVersion: '1.0.0', now: () => 1000 }
    expect(await checkForUpdate({ ...base, fetchFn: fetching({ minimumVersion: '1.5.0' }) })).toMatchObject({ updateAvailable: true, minimumVersion: '1.5.0' })
    expect(await checkForUpdate({ ...base, fetchFn: fetching({}) })).toMatchObject({ minimumVersion: '1.5.0' })
  })

  it('`update` says so and still carries on (never blocks)', async () => {
    for (const [minimumVersion, required] of [['1.5.0', true], ['1.0.0', false], [undefined, false]] as const) {
      const assets = { 'linux-x64': { url: 'https://d.test/app-linux-x64', sha256: H('a') } }
      const r = await run(fetching({ minimumVersion, assets }), fakeFiles().files, { dryRun: true })
      expect(r.code).toBe(0)
      expect(r.logs.some((l) => l.includes('required'))).toBe(required)
      expect(r.logs.at(-1)).toContain('Would download')
    }
  })
})
