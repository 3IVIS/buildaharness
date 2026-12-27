import { resolveConfig, type AssistantConfig } from '@buildaharness/aielia'
import { cleanConnection as clean, connectionConfigKeys, webProxyOf as webProxy, type OwnConnection } from '@buildaharness/runtime'

/**
 * What a screen with its own settings needs to reach a model and the web, and nothing more. The shape, the cleaning and the storage
 * (`pageConnection`) are the shared `own_connection` part; every screen keeps its connection under its own key.
 */
export type Connection = OwnConnection

/** What a connection form starts with when nothing is saved. */
export const NEW_CONNECTION: Connection = { provider: 'openrouter', apiKey: '' }

export const cleanConnection = (raw: unknown): Connection | undefined => clean(raw)

/** The assistant configuration for a connection. Build-time settings are only defaults; what the person saved wins. */
export function toAssistantConfig(c: Connection | undefined, buildDefaults: Partial<AssistantConfig>): AssistantConfig {
  return resolveConfig({ ...buildDefaults, ...(connectionConfigKeys(c) as Partial<AssistantConfig>) }).config
}

/** The proxy that reads web pages and searches: the one the person set, else the build's default; none means links stay links. */
export function webProxyOf(c: Connection | undefined, buildDefaults: Partial<AssistantConfig>): { url: string; token: string } | undefined {
  // A build that switches the web off keeps it off, whatever address is saved.
  if (buildDefaults.enableWeb === false) return undefined
  return webProxy(c, buildDefaults)
}
