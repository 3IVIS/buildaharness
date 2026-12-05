import { checkHttpHealth, redactUrlCredentials } from '@buildaharness/runtime'
import type { DoctorCheck } from './cli-session.js'

/**
 * GET <proxyUrl>/health, expecting {status:'ok'} (see packages/proxy/src/index.ts), hard-timed so a dead proxy
 * cannot hang /doctor or Settings. Shared by the CLI's /doctor and the apps' Settings diagnostics. Credentials in
 * the URL (user:password, query values) are masked in the label. Only fetch and AbortController, so it is
 * browser-safe; the desktop app can pass Tauri's fetch. The check itself is the shared `checkHttpHealth`.
 */
export function checkProxyHealth(proxyUrl: string, fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<DoctorCheck> {
  return checkHttpHealth(proxyUrl, { fetch: fetchImpl, display: redactUrlCredentials(proxyUrl), timeoutMs: 3000 })
}
