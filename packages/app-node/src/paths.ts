import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AppIdentity } from '@buildaharness/runtime'

/** The folder in the user's home under which every app built from these parts keeps its data. */
export const BUILDAHARNESS_DIR = '.buildaharness'

/** Where an app keeps its data and settings: `~/.buildaharness/<legacy.dataDirName or id>`. */
export function appPaths(identity: AppIdentity, home: string = homedir()): { dataDir: string; configFile: string } {
  const dataDir = join(home, BUILDAHARNESS_DIR, identity.legacy?.dataDirName ?? identity.id)
  return { dataDir, configFile: join(dataDir, 'config.json') }
}
