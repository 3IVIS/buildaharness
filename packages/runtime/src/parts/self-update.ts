/**
 * Self-update of a standalone binary, over ports: find the latest release (a product manifest first, a release list
 * as fallback), compare versions, download, verify the hash, replace the binary, and the passive throttled "an update
 * is available" check. Nothing here touches the network, the file system or the process: the app passes a fetch, a
 * file port (download, hash, remove, make a directory, replace) and a small cache store. app-node has the Node ones.
 *
 * The checks that protect the user are exact and unconditional: every manifest and asset URL must be https (and a
 * redirect must not end on http); the binary is verified against the manifest's hash (a different origin than the
 * binary) and the sidecar file is a cross-check (a manifest entry without a hash is refused; only the release-list
 * fallback relies on the sidecar alone); the file is re-hashed from disk before it is installed; no checksum
 * means no install; a failed run removes the temporary file and leaves the old binary alone.
 */

export const DEFAULT_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
export const UPDATE_REQUEST_TIMEOUT_MS = 5_000
export const UPDATE_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000

export interface ReleaseAsset {
  url: string
  /** From the manifest: the trusted hash. Absent on the release-list fallback. */
  sha256?: string
  size?: number
}

export interface ReleaseInfo {
  tag: string
  version: string
  /** Keyed `<platform>-<arch>`, e.g. `linux-x64`, `darwin-arm64`, `win32-x64`. */
  assets: Record<string, ReleaseAsset>
  source: 'manifest' | 'github'
  /** From the manifest: versions below this one must update. Absent: no minimum. */
  minimumVersion?: string
}

export interface UpdateCheckCache {
  checkedAt: number
  latestVersion?: string
  latestTag?: string
  minimumVersion?: string
  /** ETag of the release-list response, for conditional re-requests. */
  etag?: string
}

/** Where releases are found and how they are named. */
export interface ReleaseSource {
  manifestUrl: string
  releasesApiUrl: string
  /** Only tags starting with this count (`aielia-v`): one release list holds many products. */
  tagPrefix: string
  /** Asset files are `<assetPrefix><platform>-<arch>[.exe]` (`aielia-`). */
  assetPrefix: string
  /**
   * When set, `runUpdate` only installs a binary from under this URL (ending in `/`), whatever the manifest or the
   * release list says: a rewritten manifest carries a matching hash, so the hash alone cannot catch it.
   */
  assetUrlPrefix?: string
}

export interface FetchOptions {
  fetchFn?: typeof fetch
  /** Test-only: permit http:// URLs. Production never sets this. */
  allowInsecureHttp?: boolean
}

/** Numeric `major.minor.patch` comparison; a `-prerelease` suffix sorts below the same release. Returns <0, 0, >0. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): { nums: number[]; pre: boolean } => {
    const [core, pre] = v.replace(/^v/, '').split('-', 2)
    const nums = core.split('.').map((n) => Number.parseInt(n, 10) || 0)
    while (nums.length < 3) nums.push(0)
    return { nums, pre: pre !== undefined }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i]
  if (pa.pre !== pb.pre) return pa.pre ? -1 : 1
  return 0
}

/** Throws on anything but https:// (unless the test-only override is set). Applied to the manifest URL and every asset URL. */
export function assertHttps(url: string, allowInsecureHttp = false): void {
  let protocol: string
  try {
    protocol = new URL(url).protocol
  } catch {
    throw new Error(`Refusing malformed URL: ${url}`)
  }
  if (protocol === 'https:') return
  if (protocol === 'http:' && allowInsecureHttp) return
  throw new Error(`Refusing non-HTTPS URL: ${url}`)
}

/** Throws unless `url` is `<prefix><file>` or `<prefix><tag>/<file>`, compared after URL normalisation (so `..` cannot climb out). */
export function assertAssetUrlUnder(url: string, prefix: string): void {
  let href = ''
  try {
    href = new URL(url).href
  } catch {
    // refused below
  }
  const rest = href.startsWith(prefix) ? href.slice(prefix.length) : ''
  if (!/^(?:[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(rest)) throw new Error(`Refusing a download URL outside ${prefix}: ${url}`)
}

/**
 * Whether the passive check may make its unsolicited outbound request at all. Off for scripted runs (stdin not a TTY, or
 * the app's non-interactive variable set) and when opted out. `nonInteractiveVar` names that variable.
 */
export function shouldRunPassiveUpdateCheck(input: {
  updateCheck: 'enabled' | 'disabled' | undefined
  env: Record<string, string | undefined>
  stdinIsTty: boolean
  nonInteractiveVar?: string
}): boolean {
  if (input.updateCheck === 'disabled') return false
  if (!input.stdinIsTty) return false
  if (input.env[input.nonInteractiveVar ?? 'ASSISTANT_NON_INTERACTIVE_APPROVAL'] !== undefined) return false
  return true
}

/** The cache file's content to a cache, or nothing when it is not one. */
export function parseUpdateCache(text: string): UpdateCheckCache | null {
  try {
    const parsed = JSON.parse(text) as Partial<UpdateCheckCache>
    if (typeof parsed.checkedAt !== 'number') return null
    return parsed as UpdateCheckCache
  } catch {
    return null
  }
}

/** `{ minimumVersion }` when it is a string, otherwise nothing (so it is left out of results and the cache). */
const minimumOf = (v: unknown): { minimumVersion?: string } => (typeof v === 'string' ? { minimumVersion: v } : {})

/** Whether `current` is below the release's minimum. False when there is none. */
function isBelowMinimum(current: string, minimumVersion: string | undefined): boolean {
  return minimumVersion !== undefined && compareVersions(current, minimumVersion) < 0
}

export function parseManifest(json: unknown, allowInsecureHttp: boolean): ReleaseInfo {
  const m = json as { tag?: unknown; version?: unknown; assets?: unknown; minimumVersion?: unknown }
  if (typeof m?.tag !== 'string' || typeof m.version !== 'string' || typeof m.assets !== 'object' || m.assets === null) {
    throw new Error('Malformed update manifest')
  }
  const assets: Record<string, ReleaseAsset> = {}
  for (const [key, raw] of Object.entries(m.assets as Record<string, Record<string, unknown>>)) {
    if (typeof raw?.url !== 'string') continue
    assertHttps(raw.url, allowInsecureHttp)
    assets[key] = {
      url: raw.url,
      sha256: typeof raw.sha256 === 'string' ? raw.sha256.toLowerCase() : undefined,
      size: typeof raw.size === 'number' ? raw.size : undefined,
    }
  }
  return { tag: m.tag, version: m.version, assets, source: 'manifest', ...minimumOf(m.minimumVersion) }
}

export interface GithubRelease {
  tag_name: string
  draft?: boolean
  prerelease?: boolean
  assets?: Array<{ name: string; browser_download_url: string; size?: number }>
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `aielia-linux-x64` / `aielia-win32-x64.exe` to `linux-x64` / `win32-x64`; sidecar `.sha256` files are not binaries. */
export function assetKeyFromName(name: string, assetPrefix: string): string | null {
  const m = new RegExp(`^${escapeRegExp(assetPrefix)}([a-z0-9]+-[a-z0-9]+?)(?:\\.exe)?$`).exec(name)
  return m ? m[1] : null
}

export function parseGithubReleases(releases: GithubRelease[], source: Pick<ReleaseSource, 'tagPrefix' | 'assetPrefix'>, allowInsecureHttp: boolean): ReleaseInfo | null {
  let best: ReleaseInfo | null = null
  for (const r of releases) {
    if (r.draft || r.prerelease || !r.tag_name.startsWith(source.tagPrefix)) continue
    const version = r.tag_name.slice(source.tagPrefix.length)
    if (best && compareVersions(version, best.version) <= 0) continue
    const assets: Record<string, ReleaseAsset> = {}
    for (const a of r.assets ?? []) {
      const key = assetKeyFromName(a.name, source.assetPrefix)
      if (!key) continue
      assertHttps(a.browser_download_url, allowInsecureHttp)
      assets[key] = { url: a.browser_download_url, size: a.size }
    }
    best = { tag: r.tag_name, version, assets, source: 'github' }
  }
  return best
}

/** `redirect: 'follow'` would silently accept an https to http hop; refuse a response whose final URL is not https. */
function assertFinalUrlHttps(res: Response, allowInsecureHttp: boolean): void {
  if (res.url) assertHttps(res.url, allowInsecureHttp)
}

async function getJson(fetchFn: typeof fetch, url: string, headers: Record<string, string> = {}, allowInsecureHttp = false): Promise<Response> {
  const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(UPDATE_REQUEST_TIMEOUT_MS), redirect: 'follow' })
  assertFinalUrlHttps(res, allowInsecureHttp)
  return res
}

/**
 * Resolves the latest release: the manifest first, the release list (filtered to the tag prefix, ETag-cached) as
 * fallback. A plain GET each: no query string, no identifiers. Returns `notModified` when the list answered 304 to the
 * cached ETag; the caller then keeps the cached version.
 */
export async function fetchLatestRelease(
  options: FetchOptions & ReleaseSource,
  etag?: string,
): Promise<{ release: ReleaseInfo; etag?: string } | { notModified: true }> {
  const fetchFn = options.fetchFn ?? fetch
  const insecure = options.allowInsecureHttp ?? false
  assertHttps(options.manifestUrl, insecure)
  assertHttps(options.releasesApiUrl, insecure)

  let manifestError: unknown
  try {
    const res = await getJson(fetchFn, options.manifestUrl, {}, insecure)
    if (res.ok) return { release: parseManifest(await res.json(), insecure) }
    manifestError = new Error(`manifest HTTP ${res.status}`)
  } catch (err) {
    manifestError = err
  }

  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
  if (etag) headers['If-None-Match'] = etag
  const res = await getJson(fetchFn, options.releasesApiUrl, headers, insecure)
  if (res.status === 304 && etag) return { notModified: true }
  if (!res.ok) {
    throw new Error(`Could not check for updates (manifest: ${(manifestError as Error)?.message ?? manifestError}; GitHub: HTTP ${res.status})`)
  }
  const release = parseGithubReleases((await res.json()) as GithubRelease[], options, insecure)
  if (!release) throw new Error(`No ${options.tagPrefix}* release found`)
  return { release, etag: res.headers.get('etag') ?? undefined }
}

export interface UpdateCheckResult {
  latestVersion: string
  latestTag?: string
  updateAvailable: boolean
  minimumVersion?: string
}

export interface UpdateCacheStore {
  read(): UpdateCheckCache | null
  /** Never throws: a read-only home just means the check is not throttled. */
  write(cache: UpdateCheckCache): void
}

/**
 * The passive check, throttled through the cache store. Never throws: any failure resolves to `null`, since an
 * unsolicited background check must never disturb a session. The caller gates it with `shouldRunPassiveUpdateCheck`
 * first and does not await it before the prompt renders.
 */
export async function checkForUpdate(
  options: FetchOptions & ReleaseSource & { cache: UpdateCacheStore; currentVersion: string; now?: () => number; intervalMs?: number },
): Promise<UpdateCheckResult | null> {
  const now = (options.now ?? Date.now)()
  const current = options.currentVersion
  const cached = options.cache.read()
  try {
    if (cached?.latestVersion && now - cached.checkedAt < (options.intervalMs ?? DEFAULT_CHECK_INTERVAL_MS)) {
      return { latestVersion: cached.latestVersion, latestTag: cached.latestTag, updateAvailable: compareVersions(cached.latestVersion, current) > 0, ...minimumOf(cached.minimumVersion) }
    }
    const result = await fetchLatestRelease(options, cached?.etag)
    if ('notModified' in result) {
      options.cache.write({ ...cached!, checkedAt: now })
      const v = cached!.latestVersion!
      return { latestVersion: v, latestTag: cached!.latestTag, updateAvailable: compareVersions(v, current) > 0, ...minimumOf(cached!.minimumVersion) }
    }
    const { version, tag, minimumVersion } = result.release
    options.cache.write({ checkedAt: now, latestVersion: version, latestTag: tag, etag: result.etag, ...minimumOf(minimumVersion) })
    return { latestVersion: version, latestTag: tag, updateAvailable: compareVersions(version, current) > 0, ...minimumOf(minimumVersion) }
  } catch {
    return null
  }
}

export interface UpdateWording {
  /** `aielia`. */
  appName: string
  /** What an npm install runs instead, e.g. `npm update -g @buildaharness/aielia`. */
  npmHint: string
}

/** One-line notice; the instruction branches on how this copy was installed. Says so when the running version is below the minimum. */
export function updateAvailableNotice(latestVersion: string, currentVersion: string, isSea: boolean, wording: UpdateWording = { appName: 'aielia', npmHint: 'npm update -g @buildaharness/aielia' }, minimumVersion?: string): string {
  const how = isSea ? `run \`${wording.appName} update\`` : `run \`${wording.npmHint}\``
  const required = isBelowMinimum(currentVersion, minimumVersion) ? ' This update is required.' : ''
  return `A newer ${wording.appName} is available (${currentVersion} → ${latestVersion}) — ${how}.${required}`
}

/**
 * The hash decision, in one place. `asset` is the manifest's hash, `sidecar` the file next to the binary, `actual` the
 * streamed hash, `onDisk` the hash of the file as it is on disk now. Throws with the exact refusal; otherwise returns.
 */
export function verifyDownloadHashes(h: { asset?: string; sidecar: string | null; actual: string; onDisk: string }): void {
  const expected = h.asset ?? h.sidecar
  if (!expected) throw new Error('No checksum available for this release — refusing to install an unverified binary')
  if (h.onDisk !== h.actual) throw new Error('Downloaded file changed on disk during verification — download discarded')
  if (h.actual !== expected) throw new Error(`Checksum mismatch (expected ${expected}, got ${h.actual}) — download discarded`)
  if (h.asset && h.sidecar && h.sidecar !== h.asset) {
    throw new Error('Checksum sidecar disagrees with the release manifest — download discarded')
  }
}

/** The lowercase 64-hex digest a sidecar file holds, or nothing. */
export function parseSidecarHash(text: string): string | null {
  const m = /[0-9a-fA-F]{64}/.exec(text)
  return m ? m[0].toLowerCase() : null
}

/** What the update needs from the machine. app-node's `createNodeUpdateFiles` implements it. */
export interface UpdateFiles {
  /** Stream `url` to `dest` (refusing to write through anything already there) and return the lowercase hex sha256 of exactly the bytes written. */
  download(fetchFn: typeof fetch, url: string, dest: string, allowInsecureHttp: boolean): Promise<string>
  /** sha256 of the file as it is on disk right now. */
  sha256OfFile(path: string): Promise<string>
  remove(path: string): void
  makeDir(dir: string): void
  /** Atomic replace of the binary at `execPath` with the verified file `newFile`, with rollback. */
  replace(execPath: string, newFile: string, platform: string): void
  dirname(path: string): string
}

export interface RunUpdateInput extends FetchOptions, ReleaseSource {
  dryRun?: boolean
  files: UpdateFiles
  cache: UpdateCacheStore
  currentVersion: string
  isSea: boolean
  /** `<platform>-<arch>`, e.g. `linux-x64`. */
  platformKey: string
  platform: string
  execPath: string
  now?: () => number
  log: (line: string) => void
  wording?: UpdateWording
}

async function fetchSidecarHash(fetchFn: typeof fetch, assetUrl: string, allowInsecureHttp: boolean): Promise<string | null> {
  try {
    const res = await getJson(fetchFn, `${assetUrl}.sha256`, {}, allowInsecureHttp)
    if (!res.ok) return null
    return parseSidecarHash(await res.text())
  } catch {
    return null
  }
}

/**
 * `<app> update [--dry-run]`. Returns the exit code (0 = up to date, updated, or dry-run reported; 1 = refused or
 * failed) and reports through `log`. Always a fresh check, never the throttled cache, and works whatever the opt-out.
 */
export async function runUpdate(input: RunUpdateInput): Promise<number> {
  const { log, files, currentVersion: current } = input
  const wording = input.wording ?? { appName: 'aielia', npmHint: 'npm update -g @buildaharness/aielia' }
  const fetchFn = input.fetchFn ?? fetch
  const insecure = input.allowInsecureHttp ?? false

  if (!input.isSea) {
    log(`${wording.appName} update only replaces the standalone binary. This copy was installed with npm — run: ${wording.npmHint}`)
    return 1
  }

  let release: ReleaseInfo
  try {
    const result = await fetchLatestRelease(input) // no etag: an explicit update always wants a full answer
    if ('notModified' in result) throw new Error('unexpected 304')
    release = result.release
    input.cache.write({ checkedAt: (input.now ?? Date.now)(), latestVersion: release.version, latestTag: release.tag, etag: result.etag, ...minimumOf(release.minimumVersion) })
  } catch (err) {
    log(`Could not check for updates: ${(err as Error).message}`)
    return 1
  }

  if (compareVersions(release.version, current) <= 0) {
    log(`${wording.appName} ${current} is up to date.`)
    return 0
  }

  if (isBelowMinimum(current, release.minimumVersion)) log(`This update is required (minimum version ${release.minimumVersion}).`)

  const key = input.platformKey
  const asset = release.assets[key]
  if (!asset) {
    log(`Release ${release.tag} has no build for ${key}.`)
    return 1
  }
  try {
    if (input.assetUrlPrefix !== undefined) assertAssetUrlUnder(asset.url, input.assetUrlPrefix)
    // A manifest that leaves a hash out must not downgrade the check to the sidecar, which sits beside the binary.
    if (release.source === 'manifest' && !asset.sha256) throw new Error(`The release manifest has no checksum for ${key} — refusing to install`)
  } catch (err) {
    log(`Update failed: ${(err as Error).message}`)
    return 1
  }
  if (input.dryRun) {
    log(`Update available: ${current} → ${release.version} (${release.tag}). Would download ${asset.url}`)
    return 0
  }

  const execPath = input.execPath
  const tmp = `${execPath}.update.tmp`
  try {
    assertHttps(asset.url, insecure)
    log(`Downloading ${wording.appName} ${release.version} (${key})…`)
    const actual = await files.download(fetchFn, asset.url, tmp, insecure)
    // Trust split: the binary comes from one origin, its hash from the manifest on another; verify against the
    // manifest's hash so compromising one origin is not enough. The sidecar is a cross-check (and the only hash on
    // the release-list fallback, where both come from the same origin).
    const sidecar = await fetchSidecarHash(fetchFn, asset.url, insecure)
    // Re-hash what is on disk: the streamed hash alone cannot see the file being altered after it was written.
    const onDisk = await files.sha256OfFile(tmp)
    verifyDownloadHashes({ asset: asset.sha256, sidecar, actual, onDisk })
    files.makeDir(files.dirname(execPath))
    files.replace(execPath, tmp, input.platform)
    log(`Updated ${wording.appName} ${current} → ${release.version}. Restart to use the new version.`)
    return 0
  } catch (err) {
    files.remove(tmp)
    log(`Update failed: ${(err as Error).message}`)
    return 1
  }
}
