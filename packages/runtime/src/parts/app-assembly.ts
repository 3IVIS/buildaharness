import type { AppIdentity } from './app-identity'

/**
 * The generic half of assembling an app: what a surface supplies (client, storage, tools, which optional features it enables)
 * and what the configuration derives are joined into the options the app is created with. The option type, the config type
 * and the platform type belong to the app and are passed in; nothing here knows them. Keys that come out undefined are
 * omitted, so the app's own defaults apply. Environment pins are the settings table's job (`defineSettings`), not this one's.
 */

/** Drops keys whose value is undefined (a key set to null, false or 0 stays). */
export function omitUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

/** Which optional features a surface switches on, as named flags. A preset per surface is plain data. */
export type FeatureFlags = Record<string, boolean>

/** Options added only when the platform's preset has the feature on. Return undefined to add nothing. */
export interface AssemblyGate<Config, Platform, Options, Flag extends string> {
  feature: Flag
  apply(config: Config, platform: Platform): Partial<Options> | undefined
}

export interface AssemblySpec<Config, Platform, Options, Flag extends string> {
  /** Passed by every surface. */
  base(config: Config, platform: Platform): Partial<Options>
  /** In order; a later gate overrides an earlier one on the same key. */
  gates?: readonly AssemblyGate<Config, Platform, Options, Flag>[]
}

/** The assembler: base options, then each gate whose feature is on, with undefined keys omitted. */
export function defineAssembly<Config, Platform extends { features: Record<Flag, boolean> }, Options extends object, Flag extends string = string>(
  spec: AssemblySpec<Config, Platform, Options, Flag>,
): (config: Config, platform: Platform) => Options {
  return (config, platform) => {
    const options: Record<string, unknown> = { ...spec.base(config, platform) }
    for (const gate of spec.gates ?? []) {
      if (!platform.features[gate.feature]) continue
      const added = gate.apply(config, platform)
      if (added) Object.assign(options, added)
    }
    return omitUndefined(options) as Options
  }
}

/** Names an app derives from its identity: where it keeps data, how its variables and storage keys are spelled. */
export interface AppNames {
  dataDirName: string
  /** Earlier data folder name, when the identity has one: look here when the current folder is empty. */
  legacyDataDirName?: string
  storageNamespace: string
  legacyStorageNamespace?: string
  /** `<ENVPREFIX>_<NAME>` */
  envName(name: string): string
  /** `<namespace>:<name>` in the current namespace. */
  storageKey(name: string): string
  /** Keys to look under, current first, then the legacy namespace. */
  storageKeys(name: string): string[]
}

export function appNames(identity: AppIdentity): AppNames {
  const legacy = identity.legacy
  const storageNamespace = identity.id
  return {
    dataDirName: identity.id,
    legacyDataDirName: legacy?.dataDirName,
    storageNamespace,
    legacyStorageNamespace: legacy?.storageNamespace,
    envName: (name) => `${identity.envPrefix}_${name}`,
    storageKey: (name) => `${storageNamespace}:${name}`,
    storageKeys: (name) => [`${storageNamespace}:${name}`, ...(legacy?.storageNamespace ? [`${legacy.storageNamespace}:${name}`] : [])],
  }
}

/** Prompt files an app refers to by name, read through a port so a folder, a bundle or a test can supply them. */
export type PromptRefs<Name extends string = string> = Readonly<Record<Name, string>>

export class PromptMissingError extends Error {
  constructor(readonly promptName: string, readonly file: string) {
    super(`Prompt "${promptName}" is not available: file ${file} was not found`)
  }
}

/** Reads every referenced prompt. Throws PromptMissingError naming the first one that is absent. */
export async function loadPrompts<Name extends string>(refs: PromptRefs<Name>, readText: (file: string) => Promise<string | undefined>): Promise<Record<Name, string>> {
  const out = {} as Record<Name, string>
  for (const name of Object.keys(refs) as Name[]) {
    const text = await readText(refs[name])
    if (text === undefined) throw new PromptMissingError(name, refs[name])
    out[name] = text
  }
  return out
}
