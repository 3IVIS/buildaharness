/**
 * `bah update`: replace this standalone binary with the latest release. The logic is the one Aielia uses (`runUpdate` in
 * @buildaharness/runtime, the file port in @buildaharness/app-node); this file holds what is `bah`'s own: the manifest URL, the `bah-v*`
 * tag and `bah-<platform>-<arch>` asset naming, the data folder, the running version and whether this copy is a standalone binary.
 *
 * Release discovery never uses GitHub's /releases/latest (this repo publishes several product lines into one list): the product manifest
 * on buildaharness.com is tried first, then the Releases API filtered to `bah-v*` tags. The download is checked against the manifest's
 * sha256 before it replaces anything.
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runUpdate } from '@buildaharness/runtime'
import { createFileUpdateCache, createNodeUpdateFiles } from '@buildaharness/app-node'
import { BAH_VERSION } from './version.js'

export const MANIFEST_URL = 'https://buildaharness.com/bah/latest.json'
export const RELEASES_API_URL = 'https://api.github.com/repos/3IVIS/buildaharness/releases?per_page=50'
export const RELEASE_TAG_PREFIX = 'bah-v'
/** The only place `bah update` installs a binary from: this repository's GitHub releases. */
export const ASSET_URL_PREFIX = 'https://github.com/3IVIS/buildaharness/releases/download/'
const ASSET_PREFIX = 'bah-'
const WORDING = { appName: 'bah', npmHint: 'npm update -g @buildaharness/bah' }

export interface SelfUpdateOptions {
  fetchFn?: typeof fetch
  manifestUrl?: string
  releasesApiUrl?: string
  /** Defaults to `ASSET_URL_PREFIX`. Tests with a mock server name theirs; nothing else (no env, no config) sets it. */
  assetUrlPrefix?: string
  /** Test only: permit http:// URLs (a local mock server). */
  allowInsecureHttp?: boolean
  now?: () => number
  dataDir?: string
  currentVersion?: string
  platform?: NodeJS.Platform
  arch?: string
  execPath?: string
  isSea?: boolean
  dryRun?: boolean
  log?: (line: string) => void
}

/** True only inside a Node single executable; false under npm or tsx, where nothing can replace itself. */
export function isRunningAsSea(): boolean {
  try {
    return (createRequire(import.meta.url)('node:sea') as { isSea(): boolean }).isSea()
  } catch {
    return false
  }
}

export function runUpdateCommand(input: SelfUpdateOptions = {}): Promise<number> {
  const platform = input.platform ?? process.platform
  return runUpdate({
    fetchFn: input.fetchFn,
    allowInsecureHttp: input.allowInsecureHttp,
    manifestUrl: input.manifestUrl ?? MANIFEST_URL,
    releasesApiUrl: input.releasesApiUrl ?? RELEASES_API_URL,
    tagPrefix: RELEASE_TAG_PREFIX,
    assetPrefix: ASSET_PREFIX,
    assetUrlPrefix: input.assetUrlPrefix ?? ASSET_URL_PREFIX,
    dryRun: input.dryRun,
    files: createNodeUpdateFiles(),
    cache: createFileUpdateCache(input.dataDir ?? join(homedir(), '.buildaharness', 'bah')),
    currentVersion: input.currentVersion ?? BAH_VERSION,
    isSea: input.isSea ?? isRunningAsSea(),
    platformKey: `${platform}-${input.arch ?? process.arch}`,
    platform,
    execPath: input.execPath ?? process.execPath,
    now: input.now,
    log: input.log ?? ((line: string) => void process.stdout.write(`${line}\n`)),
    wording: WORDING,
  } as Parameters<typeof runUpdate>[0])
}
