import { describe, it, expect } from 'vitest'
import { buildManifest, checkAgainstPublished, checkAssetUrls, platformKeyFromAssetName, readMinimumVersion, PRODUCTS } from './generate-aielia-manifest.mjs'

const H = (c) => c.repeat(64)
const file = (name, c, size = 100) => ({ name, size, sidecar: `${H(c)}  ${name}\n` })
const FILES = [
  file('aielia-darwin-arm64', 'a'),
  file('aielia-darwin-x64', 'b'),
  file('aielia-linux-x64', 'c'),
  file('aielia-win32-x64.exe', 'D'),
  { name: 'aielia-linux-x64.sha256', size: 1, sidecar: '' },
]

describe('generate-aielia-manifest', () => {
  it('maps asset names to platform keys and ignores sidecars', () => {
    expect(platformKeyFromAssetName('aielia-linux-x64')).toBe('linux-x64')
    expect(platformKeyFromAssetName('aielia-win32-x64.exe')).toBe('win32-x64')
    expect(platformKeyFromAssetName('aielia-linux-x64.sha256')).toBeNull()
  })

  it('emits the schema self-update.ts parses: tag-scoped URLs, lowercased sha256, sizes', () => {
    const m = buildManifest({ tag: 'aielia-v0.3.1', repo: '3IVIS/buildaharness', files: FILES })
    expect(m.tag).toBe('aielia-v0.3.1')
    expect(m.version).toBe('0.3.1')
    expect(Object.keys(m.assets)).toEqual(['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'])
    expect(m.assets['win32-x64']).toEqual({
      url: 'https://github.com/3IVIS/buildaharness/releases/download/aielia-v0.3.1/aielia-win32-x64.exe',
      sha256: H('d'),
      size: 100,
    })
    expect(JSON.stringify(m)).not.toContain('/releases/latest')
  })

  it('refuses a non-aielia tag, a missing platform, and a missing/garbled checksum', () => {
    expect(() => buildManifest({ tag: 'harness-v1.0.0', repo: 'o/r', files: FILES })).toThrow(/does not start with/)
    expect(() => buildManifest({ tag: 'aielia-v0.3.1', repo: 'o/r', files: FILES.slice(1) })).toThrow(/missing binaries for: darwin-arm64/)
    const bad = [...FILES.slice(1), { name: 'aielia-darwin-arm64', size: 1, sidecar: 'nope' }]
    expect(() => buildManifest({ tag: 'aielia-v0.3.1', repo: 'o/r', files: bad })).toThrow(/No sha256/)
  })

  it('writes the minimum version from its one definition, and not for a release older than it', () => {
    const minimumVersion = readMinimumVersion()
    expect(minimumVersion).toBe('0.3.15')
    const at = (v, min) => buildManifest({ tag: `aielia-v${v}`, repo: 'o/r', files: FILES, minimumVersion: min })
    expect(at('0.3.15', minimumVersion).minimumVersion).toBe('0.3.15')
    expect(at('0.10.0', minimumVersion).minimumVersion).toBe('0.3.15')
    expect(at('0.3.14', minimumVersion)).not.toHaveProperty('minimumVersion')
    expect(at('0.3.15', undefined)).not.toHaveProperty('minimumVersion')
    expect(() => readMinimumVersion('nothing here')).toThrow(/not found/)
  })

  it('refuses a changed checksum for a recorded version, and a release older than the published one', () => {
    const m = buildManifest({ tag: 'aielia-v0.3.2', repo: 'o/r', files: FILES })
    const next = checkAgainstPublished({ manifest: m, ledger: { minimumVersion: '0.3.0', versions: {} }, current: null })
    expect(next.minimumVersion).toBe('0.3.0')
    expect(next.versions['0.3.2']['linux-x64']).toBe(H('c'))
    // the same release again is fine; the same version with another binary is not
    expect(() => checkAgainstPublished({ manifest: m, ledger: next, current: m })).not.toThrow()
    const rebuilt = buildManifest({ tag: 'aielia-v0.3.2', repo: 'o/r', files: [file('aielia-linux-x64', 'e'), ...FILES.filter((f) => f.name !== 'aielia-linux-x64')] })
    expect(() => checkAgainstPublished({ manifest: rebuilt, ledger: next, current: null })).toThrow(/linux-x64 changed/)
    // the published manifest counts even when the record lost the entry
    expect(() => checkAgainstPublished({ manifest: rebuilt, ledger: { versions: {} }, current: m })).toThrow(/changed/)
    const older = buildManifest({ tag: 'aielia-v0.3.1', repo: 'o/r', files: FILES })
    expect(() => checkAgainstPublished({ manifest: older, ledger: next, current: m })).toThrow(/older than the published/)
    expect(() => checkAgainstPublished({ manifest: m, ledger: {}, current: null })).toThrow(/no "versions"/)
    expect(() => buildManifest({ tag: 'aielia-v0.3.2-rc1', repo: 'o/r', files: FILES })).toThrow(/prerelease/)
  })

  it('checkAssetUrls reports every non-200 and any thrown network error', async () => {
    const m = buildManifest({ tag: 'aielia-v0.3.1', repo: 'o/r', files: FILES })
    const ok = await checkAssetUrls(m, async () => ({ status: 200 }))
    expect(ok).toEqual([])
    const failures = await checkAssetUrls(m, async (url) => {
      if (url.endsWith('linux-x64')) return { status: 404 }
      if (url.endsWith('.exe')) throw new Error('boom')
      return { status: 200 }
    })
    expect(failures).toHaveLength(2)
    expect(failures.join('\n')).toMatch(/linux-x64: HTTP 404/)
    expect(failures.join('\n')).toMatch(/win32-x64: boom/)
  })
})

describe('the manifest of another product (bah)', () => {
  const bah = [file('bah-darwin-arm64', 'e'), file('bah-darwin-x64', 'f'), { name: 'bah-darwin-x64.sha256', size: 1, sidecar: '' }]

  it('names its own tag prefix, asset names and required platforms, and leaves Aielia as it was', () => {
    expect(PRODUCTS.aielia.tagPrefix).toBe('aielia-v')
    expect(platformKeyFromAssetName('bah-darwin-arm64', 'bah')).toBe('darwin-arm64')
    expect(platformKeyFromAssetName('bah-darwin-arm64')).toBeNull()
    expect(platformKeyFromAssetName('aielia-darwin-arm64', 'bah')).toBeNull()
    const m = buildManifest({ tag: 'bah-v0.1.0', repo: '3IVIS/buildaharness', files: bah, product: 'bah' })
    expect(m).toEqual({
      tag: 'bah-v0.1.0',
      version: '0.1.0',
      assets: {
        'darwin-arm64': { url: 'https://github.com/3IVIS/buildaharness/releases/download/bah-v0.1.0/bah-darwin-arm64', sha256: H('e'), size: 100 },
        'darwin-x64': { url: 'https://github.com/3IVIS/buildaharness/releases/download/bah-v0.1.0/bah-darwin-x64', sha256: H('f'), size: 100 },
      },
    })
  })

  it('refuses another product\'s tag and a release missing a macOS binary', () => {
    expect(() => buildManifest({ tag: 'aielia-v0.3.1', repo: 'o/r', files: bah, product: 'bah' })).toThrow('does not start with "bah-v"')
    expect(() => buildManifest({ tag: 'bah-v0.1.0', repo: 'o/r', files: bah.slice(0, 1), product: 'bah' })).toThrow('missing binaries for: darwin-x64')
  })
})
