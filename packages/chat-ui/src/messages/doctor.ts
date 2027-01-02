import { messages } from '@buildaharness/runtime/i18n'

/** The words of the app's own health checks. */
export const english = {
  webSearch: 'web search via proxy ({address})',
  unexpectedBody: 'unexpected response body',
  timedOut: 'timed out',
  claudeBinary: 'claude binary (desktop)',
  notFound: 'not found',
  workspaceRoot: 'workspace root',
  workspaceRootAt: 'workspace root ({path})',
  notResolved: 'not resolved',
  dataDir: 'data dir writable ({path})',
}
export const t = messages('chat.doctor', english)
