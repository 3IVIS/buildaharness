/**
 * Self-update for the standalone (Node SEA) `aielia` binary, plus the passive "an update is available" check.
 *
 * The logic is shared: release lookup, version order, hash verification and the update run are `@buildaharness/runtime`
 * (`runUpdate`, `checkForUpdate`, ...), and the Node file port is `@buildaharness/app-node` (`createNodeUpdateFiles`,
 * `replaceBinary`). This file keeps what is Aielia's own: the manifest URL, the `aielia-v*` tag and asset naming, the
 * default data directory, the running version, and whether this copy is a SEA.
 *
 * Release discovery never uses GitHub's `/releases/latest` (this repo publishes many product lines into one list): the
 * product manifest at myaielia.com is tried first, then the Releases API filtered to `aielia-v*` tags.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  assertHttps,
  checkForUpdate as sharedCheckForUpdate,
  compareVersions,
  DEFAULT_CHECK_INTERVAL_MS,
  fetchLatestRelease as sharedFetchLatestRelease,
  runUpdate,
  shouldRunPassiveUpdateCheck,
  updateAvailableNotice as sharedUpdateAvailableNotice,
  type ReleaseAsset,
  type ReleaseInfo,
  type UpdateCheckCache,
  type UpdateCheckResult,
} from '@buildaharness/runtime'
import { cleanupStaleUpdateFiles, createFileUpdateCache, createNodeUpdateFiles, replaceBinary } from '@buildaharness/app-node'
import { CLI_VERSION } from './version.js'
import { loadSea } from './mcp-server-asset.js'

export const MANIFEST_URL = 'https://myaielia.com/aielia-latest.json'
export const RELEASES_API_URL = 'https://api.github.com/repos/3IVIS/buildaharness/releases?per_page=50'
export const RELEASE_TAG_PREFIX = 'aielia-v'
/** The only place `aielia update` installs a binary from: this repository's GitHub releases. */
export const ASSET_URL_PREFIX = 'https://github.com/3IVIS/buildaharness/releases/download/'
export const CHECK_INTERVAL_MS = DEFAULT_CHECK_INTERVAL_MS
const ASSET_PREFIX = 'aielia-'
const NPM_UPDATE_HINT = 'npm update -g @buildaharness/aielia'
const WORDING = { appName: 'aielia', npmHint: NPM_UPDATE_HINT }

export type { ReleaseAsset, ReleaseInfo, UpdateCheckCache, UpdateCheckResult }
export { compareVersions, assertHttps, shouldRunPassiveUpdateCheck, cleanupStaleUpdateFiles, replaceBinary }

export interface SelfUpdateOptions {
  fetchFn?: typeof fetch
  manifestUrl?: string
  releasesApiUrl?: string
  /** Defaults to `ASSET_URL_PREFIX`. Tests with a mock server name theirs; nothing else (no env, no config) sets it. */
  assetUrlPrefix?: string
  /** Test-only: permit http:// manifest/asset URLs (a local mock server). Production never sets this. */
  allowInsecureHttp?: boolean
  now?: () => number
  /** Defaults to `~/.buildaharness/personal-assistant`. */
  dataDir?: string
  currentVersion?: string
  platform?: NodeJS.Platform
  arch?: string
  /** Path of the running binary. Defaults to `process.execPath` (which, in a SEA, is the binary itself). */
  execPath?: string
  /** Defaults to whether `node:sea` reports a SEA. */
  isSea?: boolean
  log?: (line: string) => void
}

const defaultDataDir = (): string => join(homedir(), '.buildaharness', 'personal-assistant')

const source = (o: SelfUpdateOptions) => ({
  fetchFn: o.fetchFn,
  allowInsecureHttp: o.allowInsecureHttp,
  manifestUrl: o.manifestUrl ?? MANIFEST_URL,
  releasesApiUrl: o.releasesApiUrl ?? RELEASES_API_URL,
  tagPrefix: RELEASE_TAG_PREFIX,
  assetPrefix: ASSET_PREFIX,
  assetUrlPrefix: o.assetUrlPrefix ?? ASSET_URL_PREFIX,
})

export function fetchLatestRelease(options: SelfUpdateOptions, etag?: string) {
  return sharedFetchLatestRelease(source(options), etag)
}

/** The passive check: 24h-throttled via `<dataDir>/update-check.json`. Never throws; resolves `null` on any failure. */
export function checkForUpdate(options: SelfUpdateOptions = {}): Promise<UpdateCheckResult | null> {
  return sharedCheckForUpdate({
    ...source(options),
    cache: createFileUpdateCache(options.dataDir ?? defaultDataDir()),
    currentVersion: options.currentVersion ?? CLI_VERSION,
    now: options.now,
  })
}

/** One-line notice; the instruction branches on how this copy was installed. */
export function updateAvailableNotice(latestVersion: string, currentVersion: string, isSea: boolean, minimumVersion?: string): string {
  return sharedUpdateAvailableNotice(latestVersion, currentVersion, isSea, WORDING, minimumVersion)
}

/** `isSea` the way the rest of the CLI decides it: false under npm/tsx, where nothing can be self-replaced. */
export function isRunningAsSea(): boolean {
  return loadSea() !== null
}

/** `aielia update [--dry-run]`. Returns the process exit code and reports through `options.log`. */
export function runUpdateCommand(input: { dryRun?: boolean } & SelfUpdateOptions = {}): Promise<number> {
  const platform = input.platform ?? process.platform
  return runUpdate({
    ...source(input),
    dryRun: input.dryRun,
    files: createNodeUpdateFiles(),
    cache: createFileUpdateCache(input.dataDir ?? defaultDataDir()),
    currentVersion: input.currentVersion ?? CLI_VERSION,
    isSea: input.isSea ?? isRunningAsSea(),
    platformKey: `${platform}-${input.arch ?? process.arch}`,
    platform,
    execPath: input.execPath ?? process.execPath,
    now: input.now,
    log: input.log ?? ((line: string) => console.log(line)),
    wording: WORDING,
  })
}
