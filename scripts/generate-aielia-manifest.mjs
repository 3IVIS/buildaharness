#!/usr/bin/env node
/**
 * Builds `aielia-latest.json` — the product-scoped update manifest that `aielia update` /
 * `install.sh` resolve (never GitHub's repo-wide `/releases/latest`, which is shared with every
 * other `*-v*` release line in this repo). Run by `.github/workflows/publish-aielia-manifest.yml`.
 *
 * Schema (must match `parseManifest` in packages/aielia/src/self-update.ts):
 *   { tag, version, minimumVersion?, assets: { "<platform>-<arch>": { url, sha256, size } } }
 *
 * `minimumVersion` is APPROVAL_V2_MIN_READER_VERSION, read from its one definition in packages/aielia/src (this script runs
 * without a build). It is left out when the release being published is itself older (a re-run for an old tag).
 *
 * Inputs: a directory holding the release's binaries (`aielia-<platform>-<arch>[.exe]`) and their
 * `.sha256` sidecars (as written by packages/aielia/scripts/build-sea-bundle.mjs).
 *
 * Usage: node scripts/generate-aielia-manifest.mjs --tag aielia-v0.3.1 --repo 3IVIS/buildaharness \
 *          --assets-dir <dir> --out aielia-latest.json [--check-urls] [--current <file>] [--checksums <file>]
 *   --check-urls  HEAD every asset URL and fail unless each resolves to a 200 (redirects followed),
 *                 so a broken manifest is never published.
 *   --current     the manifest published now; a release older than it is refused. Absent file: nothing is published yet.
 *   --checksums   the site's checksum record ({ minimumVersion?, versions: { "<version>": { "<platform>": sha256 } } }, the
 *                 one 3IVIS/myaielia's refresh job keeps). A checksum that differs from the recorded one is refused; new
 *                 ones are added. The file must exist, so that losing it does not silently switch the check off.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const TAG_PREFIX = 'aielia-v'
/** The four binaries a complete release must carry (Stage 3's matrix). */
export const REQUIRED_PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64']

/**
 * The products that publish a manifest this way. `bah` starts with the two macOS binaries (its Linux and Windows legs are added when they
 * are built); it has no minimum version of its own. Aielia is the default everywhere, so its callers are unchanged.
 */
export const PRODUCTS = {
  aielia: { tagPrefix: TAG_PREFIX, assetPrefix: 'aielia', requiredPlatforms: REQUIRED_PLATFORMS, minimumVersion: true },
  bah: { tagPrefix: 'bah-v', assetPrefix: 'bah', requiredPlatforms: ['darwin-arm64', 'darwin-x64'], minimumVersion: false },
}

// not `new URL(..., import.meta.url)`: the test runner rewrites that form into a non-file URL
const MINIMUM_VERSION_SOURCE = join(dirname(fileURLToPath(import.meta.url)), '../packages/aielia/src/approvals-shared-format-flag.ts')

/** The minimum supported version, from its definition. Throws when it is not there, so a rename cannot silently drop it. */
export function readMinimumVersion(text = readFileSync(MINIMUM_VERSION_SOURCE, 'utf8')) {
  const m = /^export const APPROVAL_V2_MIN_READER_VERSION = '(\d+\.\d+\.\d+)'/m.exec(text)
  if (!m) throw new Error('APPROVAL_V2_MIN_READER_VERSION not found')
  return m[1]
}

const olderThan = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0

/** `aielia-linux-x64` / `aielia-win32-x64.exe` → `linux-x64` / `win32-x64`; anything else (e.g. `.sha256`) → null. */
export function platformKeyFromAssetName(name, product = 'aielia') {
  const m = new RegExp(`^${PRODUCTS[product].assetPrefix}-([a-z0-9]+-[a-z0-9]+?)(?:\\.exe)?$`).exec(name)
  return m ? m[1] : null
}

/**
 * Pure: `files` is `[{name, size, sidecar}]` where `sidecar` is the text of `<name>.sha256`.
 * Throws on a bad tag, a missing/malformed checksum, or a missing required platform.
 */
export function buildManifest({ tag, repo, files, minimumVersion, product = 'aielia', requiredPlatforms = PRODUCTS[product].requiredPlatforms }) {
  const prefix = PRODUCTS[product].tagPrefix
  if (!tag.startsWith(prefix)) throw new Error(`Tag "${tag}" does not start with "${prefix}"`)
  const version = tag.slice(prefix.length)
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Tag "${tag}" carries no plain X.Y.Z version (a prerelease is not published)`)
  const assets = {}
  for (const f of files) {
    const key = platformKeyFromAssetName(f.name, product)
    if (!key) continue
    const m = /\b[0-9a-fA-F]{64}\b/.exec(f.sidecar ?? '')
    if (!m) throw new Error(`No sha256 found in the sidecar for ${f.name}`)
    assets[key] = {
      url: `https://github.com/${repo}/releases/download/${tag}/${f.name}`,
      sha256: m[0].toLowerCase(),
      size: f.size,
    }
  }
  const missing = requiredPlatforms.filter((p) => !assets[p])
  if (missing.length) throw new Error(`Release ${tag} is missing binaries for: ${missing.join(', ')}`)
  const sorted = Object.fromEntries(Object.entries(assets).sort(([a], [b]) => a.localeCompare(b)))
  const minimum = minimumVersion && !olderThan(version, minimumVersion) ? { minimumVersion } : {}
  return { tag, version, ...minimum, assets: sorted }
}

/**
 * Refuses a manifest that goes back a version or changes a checksum already seen, either in the record or in the manifest
 * published now. Pure: returns the record with this manifest's checksums added.
 */
export function checkAgainstPublished({ manifest, ledger, current }) {
  if (typeof ledger?.versions !== 'object' || ledger.versions === null) throw new Error('The checksum record has no "versions"')
  if (current && olderThan(manifest.version, current.version)) {
    throw new Error(`${manifest.tag} is older than the published ${current.tag}; refusing to go back`)
  }
  const versions = structuredClone(ledger.versions)
  for (const m of [current, manifest]) {
    if (!m) continue
    const known = (versions[m.version] ??= {})
    for (const [platform, { sha256 }] of Object.entries(m.assets)) {
      if (known[platform] && known[platform] !== sha256) {
        throw new Error(`Checksum of ${m.tag} ${platform} changed: recorded ${known[platform]}, now ${sha256}. Publish a new version instead`)
      }
      known[platform] = sha256
    }
  }
  const minimumVersion = manifest.minimumVersion ?? ledger.minimumVersion
  return { ...(minimumVersion ? { minimumVersion } : {}), versions }
}

/** HEADs every asset URL (following redirects — GitHub serves release assets via a CDN redirect). Returns the failures. */
export async function checkAssetUrls(manifest, fetchFn = fetch) {
  const failures = []
  for (const [key, a] of Object.entries(manifest.assets)) {
    try {
      const res = await fetchFn(a.url, { method: 'HEAD', redirect: 'follow' })
      if (res.status !== 200) failures.push(`${key}: HTTP ${res.status} for ${a.url}`)
    } catch (err) {
      failures.push(`${key}: ${err?.message ?? err} for ${a.url}`)
    }
  }
  return failures
}

export function readAssetDir(dir, product = 'aielia') {
  return readdirSync(dir)
    .filter((n) => platformKeyFromAssetName(n, product))
    .map((name) => {
      let sidecar
      try { sidecar = readFileSync(join(dir, `${name}.sha256`), 'utf8') } catch { /* reported by buildManifest */ }
      return { name, size: statSync(join(dir, name)).size, sidecar }
    })
}

async function main() {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i === -1 ? undefined : args[i + 1] }
  const tag = flag('--tag')
  const repo = flag('--repo')
  const dir = flag('--assets-dir')
  const out = flag('--out')
  const product = flag('--product') ?? 'aielia'
  if (!tag || !repo || !dir || !out || !PRODUCTS[product]) {
    console.error(`usage: generate-aielia-manifest.mjs --tag <${PRODUCTS[product]?.tagPrefix ?? 'aielia-v'}X.Y.Z> --repo <owner/repo> --assets-dir <dir> --out <file> [--product ${Object.keys(PRODUCTS).join('|')}] [--check-urls] [--current <file>] [--checksums <file>]`)
    process.exit(2)
  }
  const manifest = buildManifest({ tag, repo, files: readAssetDir(resolve(dir), product), product, ...(PRODUCTS[product].minimumVersion ? { minimumVersion: readMinimumVersion() } : {}) })
  const currentFile = flag('--current')
  const checksums = flag('--checksums')
  const current = currentFile && existsSync(currentFile) ? JSON.parse(readFileSync(currentFile, 'utf8')) : null
  const ledger = checksums ? checkAgainstPublished({ manifest, ledger: JSON.parse(readFileSync(checksums, 'utf8')), current }) : null
  if (args.includes('--check-urls')) {
    const failures = await checkAssetUrls(manifest)
    if (failures.length) {
      console.error(`❌  Refusing to publish a manifest with unreachable assets:\n  ${failures.join('\n  ')}`)
      process.exit(1)
    }
  }
  writeFileSync(resolve(out), JSON.stringify(manifest, null, 2) + '\n')
  if (checksums) writeFileSync(resolve(checksums), JSON.stringify(ledger, null, 2) + '\n')
  console.log(`✅  Wrote ${out}: ${tag}, ${Object.keys(manifest.assets).join(', ')}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`❌  ${err.message}`)
    process.exit(1)
  })
}
