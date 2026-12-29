import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../src/cli.js'
import { MANIFEST_URL, RELEASE_TAG_PREFIX, runUpdateCommand } from '../src/self-update.js'

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')
const NEW_BIN = Buffer.from('#!/bin/sh\necho new-bah\n')

describe('bah update', () => {
  let dir: string
  let logs: string[]
  let hits: string[]

  const stub = (version: string, sha256 = sha(NEW_BIN)): typeof fetch => async (input) => {
    const url = String(input)
    hits.push(url)
    if (url === MANIFEST_URL) {
      return new Response(JSON.stringify({ tag: `${RELEASE_TAG_PREFIX}${version}`, version, assets: { 'linux-x64': { url: 'https://example.test/dl/bah-linux-x64', sha256, size: NEW_BIN.length } } }))
    }
    if (url === 'https://example.test/dl/bah-linux-x64') return new Response(NEW_BIN)
    if (url === 'https://example.test/dl/bah-linux-x64.sha256') return new Response(`${sha(NEW_BIN)}  bah-linux-x64\n`)
    return new Response('nope', { status: 404 })
  }

  const opts = (extra: Record<string, unknown> = {}) => ({
    dataDir: join(dir, 'data'), execPath: join(dir, 'bah'), currentVersion: '0.0.1', platform: 'linux' as const, arch: 'x64', isSea: true,
    log: (l: string) => logs.push(l), assetUrlPrefix: 'https://example.test/dl/', ...extra,
  })

  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'bah-update-')); writeFileSync(join(dir, 'bah'), 'old-bah'); logs = []; hits = [] })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('reads the manifest on buildaharness.com, and only bah-v tags', () => {
    expect(MANIFEST_URL).toBe('https://buildaharness.com/bah/latest.json')
    expect(RELEASE_TAG_PREFIX).toBe('bah-v')
  })

  it('downloads, checks the published sha256 and replaces the binary', async () => {
    expect(await runUpdateCommand(opts({ fetchFn: stub('0.1.0') }))).toBe(0)
    expect(readFileSync(join(dir, 'bah'))).toEqual(NEW_BIN)
    expect(existsSync(join(dir, 'bah.update.tmp'))).toBe(false)
    expect(logs.join('\n')).toContain('0.0.1 → 0.1.0')
  })

  it("installs only from this repository's releases by default, even when the checksum matches", async () => {
    expect(await runUpdateCommand(opts({ fetchFn: stub('0.1.0'), assetUrlPrefix: undefined }))).toBe(1)
    expect(logs.join('\n')).toContain('Refusing a download URL outside https://github.com/3IVIS/buildaharness/releases/download/')
    expect(hits).not.toContain('https://example.test/dl/bah-linux-x64')
    expect(readFileSync(join(dir, 'bah'), 'utf8')).toBe('old-bah')
  })

  it('--dry-run says what would happen and changes nothing', async () => {
    expect(await runUpdateCommand(opts({ fetchFn: stub('0.1.0'), dryRun: true }))).toBe(0)
    expect(readFileSync(join(dir, 'bah'), 'utf8')).toBe('old-bah')
    expect(hits).not.toContain('https://example.test/dl/bah-linux-x64')
  })

  it('says it is up to date when the release is not newer', async () => {
    expect(await runUpdateCommand(opts({ fetchFn: stub('0.0.1') }))).toBe(0)
    expect(logs.join('\n')).toContain('up to date')
  })

  it('refuses a download that does not match the published sha256, and keeps the old binary', async () => {
    expect(await runUpdateCommand(opts({ fetchFn: stub('0.1.0', sha('something else')) }))).toBe(1)
    expect(readFileSync(join(dir, 'bah'), 'utf8')).toBe('old-bah')
  })

  it('does nothing to a copy that is not a standalone binary, and points at npm', async () => {
    expect(await runUpdateCommand(opts({ fetchFn: stub('0.1.0'), isSea: false }))).toBe(1)
    expect(readFileSync(join(dir, 'bah'), 'utf8')).toBe('old-bah')
    expect(logs.join('\n')).toContain('npm update -g @buildaharness/bah')
  })

  it('the command refuses arguments it does not know', async () => {
    let err = ''
    expect(await main(['update', '--force'], () => {}, (t) => void (err += t))).toBe(2)
    expect(err).toContain('bah <command> [project]')
  })
})
