// Pins the behaviour of self-update.ts (manifest parsing, GitHub fallback, version order, hash refusals, rollback)
// from the code as it was before the logic moved to the shared parts. Table tests over a stub fetch, no network.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareVersions, assertHttps, fetchLatestRelease, runUpdateCommand, replaceBinary, updateAvailableNotice, MANIFEST_URL, RELEASES_API_URL, RELEASE_TAG_PREFIX, CHECK_INTERVAL_MS } from './self-update.js'

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')
const json = (v: unknown, init?: ResponseInit): Response => new Response(JSON.stringify(v), init)
const stubFetch = (routes: Record<string, () => Response>): typeof fetch => (async (input: unknown) => {
  const r = routes[String(input)]
  return r ? r() : new Response('nope', { status: 404 })
}) as typeof fetch

describe('pins: constants', () => {
  it('keeps the public endpoints and tag prefix', () => {
    expect(MANIFEST_URL).toBe('https://myaielia.com/aielia-latest.json')
    expect(RELEASES_API_URL).toBe('https://api.github.com/repos/3IVIS/buildaharness/releases?per_page=50')
    expect(RELEASE_TAG_PREFIX).toBe('aielia-v')
    expect(CHECK_INTERVAL_MS).toBe(86_400_000)
  })
})

describe('pins: compareVersions table', () => {
  const rows: Array<[string, string, number]> = [
    ['1.0.0', '1.0.0', 0], ['v1.2.3', '1.2.3', 0], ['1.10.0', '1.9.9', 1], ['1', '1.0.0', 0], ['1.2', '1.2.0', 0],
    ['1.0.0-rc1', '1.0.0', -1], ['1.0.0', '1.0.0-rc1', 1], ['1.0.0-a', '1.0.0-b', 0], ['0.0.9', '0.1.0', -1], ['x', '0.0.0', 0],
  ]
  for (const [a, b, sign] of rows) it(`${a} vs ${b}`, () => expect(Math.sign(compareVersions(a, b))).toBe(sign))
})

describe('pins: assertHttps', () => {
  it('rejects ftp, file, malformed and http; allows http only with the override', () => {
    for (const u of ['ftp://x.test/a', 'file:///etc/passwd', 'not a url', 'http://x.test/a']) expect(() => assertHttps(u)).toThrow(/Refusing/)
    expect(() => assertHttps('not a url')).toThrow('Refusing malformed URL: not a url')
    expect(() => assertHttps('http://x.test/a')).toThrow('Refusing non-HTTPS URL: http://x.test/a')
    expect(() => assertHttps('http://x.test/a', true)).not.toThrow()
    expect(() => assertHttps('ftp://x.test/a', true)).toThrow()
    expect(() => assertHttps('https://x.test/a')).not.toThrow()
  })
})

describe('pins: manifest parsing', () => {
  const get = (manifest: unknown, extra: Record<string, () => Response> = {}) =>
    fetchLatestRelease({ fetchFn: stubFetch({ [MANIFEST_URL]: () => json(manifest), ...extra }) })

  it('lowercases sha256, keeps size, drops non-string urls, labels the source', async () => {
    const r = await get({ tag: 'aielia-v1.0.0', version: '1.0.0', assets: { 'linux-x64': { url: 'https://h.test/a', sha256: 'ABCDEF', size: 5 }, 'darwin-arm64': { url: 'https://h.test/b', sha256: 7, size: '5' }, bad: { url: 3 }, nul: null } })
    expect(r).toEqual({ release: { tag: 'aielia-v1.0.0', version: '1.0.0', source: 'manifest', assets: { 'linux-x64': { url: 'https://h.test/a', sha256: 'abcdef', size: 5 }, 'darwin-arm64': { url: 'https://h.test/b', sha256: undefined, size: undefined } } } })
  })
  it('a malformed manifest falls through to the GitHub list, and an http asset url is refused', async () => {
    for (const bad of [{}, { tag: 1, version: '1', assets: {} }, { tag: 't', version: '1', assets: null }, null]) {
      await expect(get(bad, { [RELEASES_API_URL]: () => new Response('x', { status: 500 }) })).rejects.toThrow(/Could not check for updates \(manifest: Malformed update manifest; GitHub: HTTP 500\)/)
    }
    await expect(get({ tag: 't', version: '1', assets: { 'linux-x64': { url: 'http://h.test/a' } } }, { [RELEASES_API_URL]: () => new Response('x', { status: 500 }) })).rejects.toThrow(/manifest: Refusing non-HTTPS/)
  })
  it('reports the manifest HTTP status when the manifest answers non-2xx', async () => {
    const f = stubFetch({ [MANIFEST_URL]: () => new Response('', { status: 503 }), [RELEASES_API_URL]: () => new Response('', { status: 502 }) })
    await expect(fetchLatestRelease({ fetchFn: f })).rejects.toThrow('Could not check for updates (manifest: manifest HTTP 503; GitHub: HTTP 502)')
  })
})

describe('pins: GitHub fallback', () => {
  const only = (releases: unknown, headers?: Record<string, string>) =>
    fetchLatestRelease({ fetchFn: stubFetch({ [RELEASES_API_URL]: () => json(releases, { headers }) }) })
  const asset = (name: string) => ({ name, browser_download_url: `https://g.test/${name}`, size: 9 })

  it('picks the highest aielia-v tag, skipping drafts, prereleases and other products; maps asset names; returns the etag', async () => {
    const r = await only([
      { tag_name: 'aielia-v0.2.0', assets: [asset('aielia-linux-x64')] },
      { tag_name: 'aielia-v0.9.0', draft: true, assets: [] },
      { tag_name: 'aielia-v0.8.0', prerelease: true, assets: [] },
      { tag_name: 'pa-v9.0.0', assets: [] },
      { tag_name: 'aielia-v0.10.0', assets: [asset('aielia-linux-x64'), asset('aielia-win32-x64.exe'), asset('aielia-darwin-arm64'), asset('aielia-linux-x64.sha256'), asset('readme.txt')] },
    ], { etag: '"e1"' })
    expect(r).toEqual({ etag: '"e1"', release: { tag: 'aielia-v0.10.0', version: '0.10.0', source: 'github', assets: {
      'linux-x64': { url: 'https://g.test/aielia-linux-x64', size: 9 },
      'win32-x64': { url: 'https://g.test/aielia-win32-x64.exe', size: 9 },
      'darwin-arm64': { url: 'https://g.test/aielia-darwin-arm64', size: 9 },
    } } })
  })
  it('fails when no aielia release exists, and refuses an http asset url', async () => {
    await expect(only([{ tag_name: 'harness-v1.0.0' }])).rejects.toThrow('No aielia-v* release found')
    await expect(only([{ tag_name: 'aielia-v1.0.0', assets: [{ name: 'aielia-linux-x64', browser_download_url: 'http://g.test/x' }] }])).rejects.toThrow('Refusing non-HTTPS URL')
  })
  it('sends the Accept header and If-None-Match, and a 304 with an etag means unchanged', async () => {
    const seen: Array<Record<string, string>> = []
    const f = (async (input: unknown, init?: RequestInit) => {
      if (String(input) === MANIFEST_URL) return new Response('', { status: 500 })
      seen.push(init?.headers as Record<string, string>)
      return new Response(null, { status: 304 })
    }) as typeof fetch
    expect(await fetchLatestRelease({ fetchFn: f }, '"v1"')).toEqual({ notModified: true })
    expect(seen[0]).toEqual({ Accept: 'application/vnd.github+json', 'If-None-Match': '"v1"' })
    await expect(fetchLatestRelease({ fetchFn: f })).rejects.toThrow('GitHub: HTTP 304')
  })
})

describe('pins: update refusals and rollback', () => {
  let dir: string
  let logs: string[]
  const BIN = Buffer.from('new-binary-bytes')
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'aielia-pin-')); writeFileSync(join(dir, 'aielia'), 'old'); logs = [] })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const run = (assetSha: string | undefined, sidecar: string | null, extra: Record<string, unknown> = {}) => {
    const url = 'https://dl.test/aielia-linux-x64'
    const f = stubFetch({
      [MANIFEST_URL]: () => json({ tag: 'aielia-v2.0.0', version: '2.0.0', assets: { 'linux-x64': { url, ...(assetSha ? { sha256: assetSha } : {}) } } }),
      [url]: () => new Response(BIN),
      ...(sidecar === null ? {} : { [`${url}.sha256`]: () => new Response(`${sidecar}  file\n`) }),
    })
    return runUpdateCommand({ fetchFn: f, dataDir: join(dir, 'd'), execPath: join(dir, 'aielia'), currentVersion: '1.0.0', platform: 'linux', arch: 'x64', isSea: true, log: (l) => logs.push(l), assetUrlPrefix: 'https://dl.test/', ...extra })
  }

  it('refuses with no checksum anywhere', async () => {
    expect(await run(undefined, null)).toBe(1)
    expect(logs.at(-1)).toBe('Update failed: The release manifest has no checksum for linux-x64 — refusing to install')
    expect(readFileSync(join(dir, 'aielia'), 'utf8')).toBe('old')
    expect(existsSync(join(dir, 'aielia.update.tmp'))).toBe(false)
  })
  it('refuses a mismatch with the exact wording and a sidecar-only mismatch on the GitHub path', async () => {
    const bad = sha('other')
    expect(await run(bad, sha(BIN))).toBe(1)
    expect(logs.at(-1)).toBe(`Update failed: Checksum mismatch (expected ${bad}, got ${sha(BIN)}) — download discarded`)
  })
  it('does not fall back to the sidecar when the manifest has no hash, even a matching one', async () => {
    expect(await run(undefined, sha(BIN))).toBe(1)
    expect(logs.at(-1)).toContain('has no checksum')
    expect(readFileSync(join(dir, 'aielia'), 'utf8')).toBe('old')
  })
  it('refuses a sidecar that disagrees with a matching manifest hash', async () => {
    expect(await run(sha(BIN), sha('x'))).toBe(1)
    expect(logs.at(-1)).toBe('Update failed: Checksum sidecar disagrees with the release manifest — download discarded')
  })
  it('accepts an upper-case manifest hash, and a missing sidecar when the manifest hash matches', async () => {
    expect(await run(sha(BIN).toUpperCase(), null)).toBe(0)
    expect(readFileSync(join(dir, 'aielia'))).toEqual(BIN)
  })
  it('a failing download answers with its HTTP status', async () => {
    const f = stubFetch({ [MANIFEST_URL]: () => json({ tag: 'aielia-v2.0.0', version: '2.0.0', assets: { 'linux-x64': { url: 'https://dl.test/a', sha256: sha(BIN) } } }) })
    expect(await runUpdateCommand({ fetchFn: f, dataDir: join(dir, 'd'), execPath: join(dir, 'aielia'), currentVersion: '1.0.0', platform: 'linux', arch: 'x64', isSea: true, log: (l) => logs.push(l), assetUrlPrefix: 'https://dl.test/' })).toBe(1)
    expect(logs.at(-1)).toBe('Update failed: Download failed: HTTP 404 for https://dl.test/a')
    expect(readFileSync(join(dir, 'aielia'), 'utf8')).toBe('old')
  })
  it('windows replace rolls back to the original when the second rename fails', () => {
    expect(() => replaceBinary(join(dir, 'aielia'), join(dir, 'missing-new'), 'win32')).toThrow()
    expect(readFileSync(join(dir, 'aielia'), 'utf8')).toBe('old')
    expect(existsSync(join(dir, 'aielia.old'))).toBe(false)
  })
  it('wording of the notice and the dry run', async () => {
    expect(updateAvailableNotice('2.0.0', '1.0.0', true)).toBe('A newer aielia is available (1.0.0 → 2.0.0) — run `aielia update`.')
    expect(updateAvailableNotice('2.0.0', '1.0.0', false)).toBe('A newer aielia is available (1.0.0 → 2.0.0) — run `npm update -g @buildaharness/aielia`.')
    expect(await run(sha(BIN), null, { dryRun: true })).toBe(0)
    expect(logs.at(-1)).toBe('Update available: 1.0.0 → 2.0.0 (aielia-v2.0.0). Would download https://dl.test/aielia-linux-x64')
  })
})
