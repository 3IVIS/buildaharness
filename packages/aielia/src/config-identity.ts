import type { AppIdentity } from '@buildaharness/runtime'
import { CLI_VERSION } from './version.js'

/** Aielia as data, for the shared parts that need a name. The `legacy` names are where existing installs keep their data. */
export const AIELIA_IDENTITY: AppIdentity = {
  id: 'aielia',
  name: 'Aielia',
  version: CLI_VERSION,
  envPrefix: 'ASSISTANT',
  homepage: 'https://myaielia.com',
  legacy: { dataDirName: 'personal-assistant', storageNamespace: 'personal-assistant' },
}
