// The version `bah --version` prints. A standalone binary has no package.json to read, so it is written here and
// scripts/check-bah-version-sync.mjs (run by the release workflow) fails when it differs from package.json.
export const BAH_VERSION = '0.0.1'
