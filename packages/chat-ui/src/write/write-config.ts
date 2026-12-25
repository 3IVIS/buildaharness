import { resolveConfig, type AssistantConfig } from '@buildaharness/aielia'
import { cleanConnection as clean, clearOwnConnection, connectionConfigKeys, loadOwnConnection, saveOwnConnection, webProxyOf as webProxy, type OwnConnection } from '@buildaharness/runtime'
import { keyStorage } from '../shared-ui/key-lock'

/**
 * What the Write page needs to reach a model and the web, and nothing more. It has its own storage and its own screen: it does not read or
 * change the settings of the Chat page, so the two can be set up, changed and cleared on their own. The shape, the cleaning and the storage are the shared `own_connection` part.
 */
export type WriteConnection = OwnConnection

const STORAGE_KEY = 'aielia-write.connection'

export const cleanConnection = (raw: unknown): WriteConnection | undefined => clean(raw)

/** Reads the saved connection; a missing, unreadable or incomplete one is undefined. Storage failures never throw. */
export function loadConnection(): WriteConnection | undefined {
  return loadOwnConnection(keyStorage, STORAGE_KEY)
}

export function saveConnection(c: WriteConnection): void {
  saveOwnConnection(keyStorage, STORAGE_KEY, c, (err) => console.warn('localStorage is unavailable — the connection will not persist.', err))
}

export function clearConnection(): void {
  clearOwnConnection(keyStorage, STORAGE_KEY)
}

/** The assistant configuration for a connection. Build-time settings are only defaults; what the writer saved wins. */
export function toAssistantConfig(c: WriteConnection | undefined, buildDefaults: Partial<AssistantConfig>): AssistantConfig {
  return resolveConfig({ ...buildDefaults, ...(connectionConfigKeys(c) as Partial<AssistantConfig>) }).config
}

/** The proxy that reads web pages and searches: the one the writer set, else the build's default; none means links stay links. */
export function webProxyOf(c: WriteConnection | undefined, buildDefaults: Partial<AssistantConfig>): { url: string; token: string } | undefined {
  // A build that switches the web off keeps it off, whatever address is saved.
  if (buildDefaults.enableWeb === false) return undefined
  return webProxy(c, buildDefaults)
}
