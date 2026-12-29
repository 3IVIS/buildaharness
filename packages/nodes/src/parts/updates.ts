// Updating and advisor surfaces: self-update of a standalone binary over ports, and the checks that keep an advisor suggestion inside its surface.
import { anything, bool, closed, code, effects, list, num, obj, oneOf, optional, part, port, reports, RUNTIME, APP_NODE, NODE_NOTE, str, note, never } from './schema'

const check = obj({ ok: bool, reason: str }, ['ok'])
const release = anything

export const updateParts = [
  part({
    id: 'parts.self_update',
    description: 'Self-update of a standalone binary over ports. Finds the latest release (the product manifest first, a tag-filtered release list as fallback, ETag-cached), compares versions, downloads, verifies the hash and replaces the binary, and runs the passive check that is throttled by a cache. Every URL must be https and a redirect must not end on http; the binary is checked against the manifest\'s hash (a different origin), the sidecar file is a cross-check, the file is hashed again from disk before install, no checksum means no install, and a failed run removes the temporary file and leaves the old binary.',
    kind: 'code',
    role: 'wiring',
    implementation: {
      import: RUNTIME,
      exports: ['runUpdate', 'checkForUpdate', 'fetchLatestRelease', 'verifyDownloadHashes', 'parseSidecarHash', 'parseManifest', 'parseGithubReleases', 'assetKeyFromName', 'parseUpdateCache', 'compareVersions', 'assertHttps', 'shouldRunPassiveUpdateCheck', 'updateAvailableNotice', 'DEFAULT_CHECK_INTERVAL_MS', 'UPDATE_REQUEST_TIMEOUT_MS', 'UPDATE_DOWNLOAD_TIMEOUT_MS'],
      types: ['ReleaseAsset', 'ReleaseInfo', 'UpdateCheckCache', 'ReleaseSource', 'FetchOptions', 'GithubRelease', 'UpdateCheckResult', 'UpdateCacheStore', 'UpdateWording', 'UpdateFiles', 'RunUpdateInput'],
    },
    operations: [
      { export: 'runUpdate', description: 'The `update [--dry-run]` command: fresh check, compare, download, verify, replace. Returns the exit code (0 up to date, updated or dry run; 1 refused or failed) and reports through `log`.', input: obj({ dryRun: bool }), code: [code('files', 'Download, hash, remove, make directory, replace (UpdateFiles).', 'UpdateFiles'), code('cache', 'The throttle cache (UpdateCacheStore).', 'UpdateCacheStore'), code('manifestUrl', 'The product manifest URL.'), code('releasesApiUrl', 'The release list URL.'), code('tagPrefix', 'Release tags start with this.'), code('assetPrefix', 'Asset files start with this.'), code('currentVersion', 'The running version.'), code('isSea', 'Whether this copy is a standalone binary.'), code('platformKey', '`<platform>-<arch>`.'), code('platform', 'The platform.'), code('execPath', 'Path of the running binary.'), code('log', 'Receives each line to show.'), optional('fetchFn', 'The fetch to use.'), optional('assetUrlPrefix', 'Only install a binary from under this URL (ending in /).'), optional('wording', 'App name and npm hint (UpdateWording).', 'UpdateWording')], output: num },
      { export: 'checkForUpdate', description: 'The passive check: served from the cache inside the interval, otherwise one lookup. Never throws; any failure is nothing.', input: obj(), code: [code('cache', 'The throttle cache.', 'UpdateCacheStore'), code('currentVersion', 'The running version.'), code('manifestUrl', 'The product manifest URL.'), code('releasesApiUrl', 'The release list URL.'), code('tagPrefix', 'Tag prefix.'), code('assetPrefix', 'Asset prefix.'), optional('fetchFn', 'The fetch to use.'), optional('now', 'The clock.'), optional('intervalMs', 'The throttle, default 24 hours.')], output: obj({ latestVersion: str, latestTag: str, updateAvailable: bool }, ['latestVersion', 'updateAvailable']), returns: 'UpdateCheckResult' },
      { export: 'fetchLatestRelease', description: 'The latest release: manifest first, release list as fallback; a 304 to the cached ETag means unchanged.', input: obj({ etag: str }), code: [code('options', 'Sources, prefixes and fetch (ReleaseSource and FetchOptions).', 'ReleaseSource')], output: release },
      { export: 'verifyDownloadHashes', description: 'The hash decision: no checksum, a file changed on disk, a mismatch or a sidecar that disagrees each throws; otherwise returns.', input: obj({ asset: str, sidecar: str, actual: str, onDisk: str }, ['sidecar', 'actual', 'onDisk']), code: [], output: obj() },
      { export: 'compareVersions', description: 'Numeric major.minor.patch order; a prerelease sorts below its release.', input: obj({ a: str, b: str }, ['a', 'b']), code: [], output: num },
      { export: 'assertHttps', description: 'Throws unless the URL is https (http only with the test override).', input: obj({ url: str, allowInsecureHttp: bool }, ['url']), code: [], output: obj() },
      { export: 'shouldRunPassiveUpdateCheck', description: 'Whether the unsolicited check may run: not opted out, a terminal, not a scripted run.', input: obj({ updateCheck: oneOf('enabled', 'disabled'), env: obj(), stdinIsTty: bool }, ['env', 'stdinIsTty']), code: [], output: bool },
      { export: 'updateAvailableNotice', description: 'One line telling the user to run the update command or the npm command, by how this copy was installed.', input: obj({ latestVersion: str, currentVersion: str, isSea: bool }, ['latestVersion', 'currentVersion', 'isSea']), code: [optional('wording', 'App name and npm hint.', 'UpdateWording')], output: str },
    ],
    ports: [port('files', 'UpdateFiles', 'The machine: streamed download with a hash, hash of the file on disk, remove, make a directory, atomic replace with rollback.'), port('cache', 'UpdateCacheStore', 'The throttle cache.'), port('fetchFn', 'fetch', 'The network.', { required: false })],
    effects: effects('irreversible', ['the binary at execPath, replaced after verification', 'the temporary file next to it, removed on failure', 'the throttle cache'], ['one GET of the manifest (a second of the release list on fallback)', 'one GET of the binary and one of its sidecar hash, in runUpdate']),
    approval: 'caller',
    failure: reports('runUpdate and checkForUpdate report failure as a result (exit code 1, or nothing) and never throw. fetchLatestRelease, verifyDownloadHashes and assertHttps throw with the reason.', [], ['Error']),
    limits: 'The URLs, tag and asset naming, wording and data directory are the app\'s. The signed hash comes from the manifest; this part does not sign anything. Whether the running copy is a standalone binary is the caller\'s answer.',
    docs: note('Self-update'),
  }),
  part({
    id: 'parts.advisor_surfaces',
    description: 'The checks that keep an advisor suggestion inside the surface it names: a change may use only the scopes the surface declares, a value must fit the surface\'s schema (boolean, bounded number, enum, string), a path on the kernel list is never a surface (directory prefix, suffix or exact path; no regular expressions), and only listed keys of a core file are open. The registry, the kernel list and the allowed keys are the app\'s data.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['checkCapabilityGrant', 'checkSurfaceValue', 'isCoreKeyAllowed', 'isKernelPathIn', 'kernelOverlapsIn', 'findSurfaceIn'], types: ['SurfaceValueSchema', 'SurfaceLike', 'GrantCheck'] },
    operations: [
      { export: 'checkCapabilityGrant', description: 'Ok when every needed scope is declared by the surface; otherwise the reason names the extra ones.', input: obj({ needed: list(str) }, ['needed']), code: [code('surface', 'The surface (id and scope).', 'SurfaceLike')], output: check, returns: 'GrantCheck' },
      { export: 'checkSurfaceValue', description: 'Ok when the value fits the surface\'s schema.', input: obj({ value: anything }, ['value']), code: [code('surface', 'The surface (value schema).', 'SurfaceLike')], output: check, returns: 'GrantCheck' },
      { export: 'isCoreKeyAllowed', description: 'Whether a key of a core file is one of the open ones.', input: obj({ key: str }, ['key']), code: [code('allowlist', 'The open keys.')], output: bool },
      { export: 'isKernelPathIn', description: 'Whether a repository path is on the kernel list, optionally extended by a private list.', input: obj({ path: str, extra: list(str) }, ['path']), code: [code('kernelPaths', 'The kernel patterns.')], output: bool },
      { export: 'kernelOverlapsIn', description: 'The registry entries whose path is a kernel path; a sound registry has none.', input: obj({}), code: [code('registry', 'The surfaces.'), code('kernelPaths', 'The kernel patterns.'), optional('extra', 'A private list.')], output: list(anything) },
      { export: 'findSurfaceIn', description: 'The surface with an id, or nothing.', input: obj({ id: str }, ['id']), code: [code('registry', 'The surfaces.')], output: anything },
    ],
    effects: effects('none'),
    failure: never('Every check answers ok or a reason; none throws.'),
    limits: 'No sending, collecting or storing: consent for sharing statistics, what is collected, its redaction and the send are other parts of an app and stay off until the user turns them on. The layer-flag registry and the kernel list are the app\'s data; a change to either is a kernel change.',
    docs: note('Advisor surfaces'),
  }),
  part({
    id: 'parts.node_self_update',
    description: 'The Node side of self-update: a streamed download that refuses to write through anything already at the path and hashes exactly the bytes written, the hash of the file on disk, an atomic replace of the running binary (rename on Unix; on Windows rename aside to `.old` and roll back if the second rename fails), the throttle cache file, and the clean-up of leftovers from an earlier update.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: APP_NODE, exports: ['createNodeUpdateFiles', 'createFileUpdateCache', 'replaceBinary', 'cleanupStaleUpdateFiles'] },
    operations: [
      { export: 'createNodeUpdateFiles', description: 'The file port for `runUpdate`.', input: obj(), code: [], output: anything },
      { export: 'createFileUpdateCache', description: 'The throttle cache as `<dataDir>/update-check.json`; an unreadable file is no cache, an unwritable directory is ignored.', input: obj({ dataDir: str, fileName: str }, ['dataDir']), code: [], output: anything },
      { export: 'replaceBinary', description: 'Install the verified file over the binary; rolls back on Windows when the second rename fails.', input: obj({ execPath: str, newFile: str, platform: str }, ['execPath', 'newFile']), code: [], output: obj() },
      { export: 'cleanupStaleUpdateFiles', description: 'Remove a previous update\'s leftovers; never throws.', input: obj({ execPath: str }), code: [], output: obj() },
    ],
    effects: effects('irreversible', ['the running binary, replaced', 'the temporary download and the `.old` copy', 'the cache file'], ['the download in createNodeUpdateFiles().download']),
    approval: 'caller',
    failure: closed('A failed download, hash read or rename throws; `runUpdate` turns that into a failed result and removes the temporary file. cleanupStaleUpdateFiles and the cache never throw.', ['Error']),
    limits: 'Which file to install and whether it was verified are `runUpdate`\'s decisions; this part trusts its caller to have verified.',
    docs: NODE_NOTE,
  }),
]
