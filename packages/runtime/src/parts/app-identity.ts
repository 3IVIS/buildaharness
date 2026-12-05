/** Who an app is, passed as data to the parts that need a name: where it keeps its files, what it calls itself. */
export interface AppIdentity {
  /** Default data folder, storage key prefix and keychain service. */
  id: string
  name: string
  version: string
  /** Prefix of the app's environment variables, without the underscore. */
  envPrefix: string
  homepage?: string
  /** Names an app used before it took this identity, kept so that existing data is still found. */
  legacy?: { dataDirName?: string; storageNamespace?: string }
}
