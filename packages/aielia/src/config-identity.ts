import type { AppIdentity } from '@buildaharness/runtime'
import { CLI_VERSION } from './version.js'

/**
 * Aielia as data, for the shared parts that need a name. The `legacy` names are where existing installs keep their data.
 * The literal below is the form the generator writes for a design's `identity` with `homepage` and `legacy` (`identityFile`, pinned by
 * packages/app-generator/test/identity.test.ts); only `version` is read from `CLI_VERSION` so the two cannot drift.
 */
export const AIELIA_IDENTITY: AppIdentity = {
  id: 'aielia',
  name: 'Aielia',
  version: CLI_VERSION,
  envPrefix: 'ASSISTANT',
  homepage: 'https://myaielia.com',
  legacy: { dataDirName: 'personal-assistant', storageNamespace: 'personal-assistant' },
}
