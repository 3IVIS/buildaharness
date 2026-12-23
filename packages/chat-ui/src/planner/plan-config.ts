import { cleanConnection, clearOwnConnection, loadOwnConnection, saveOwnConnection } from '@buildaharness/runtime'
import { markPlanSettingsShared, PLAN_KEY, planConnectionFromChat } from '../shared-settings'
import type { WriteConnection } from '../write/write-config'

/** Plan's own model connection, in the same shape as Write's and kept apart from it and from the Chat page's. */
export function loadPlanConnection(): WriteConnection | undefined {
  return loadOwnConnection(localStorage, PLAN_KEY)
}

export function savePlanConnection(c: WriteConnection): void {
  if (!cleanConnection(c)) return
  saveOwnConnection(localStorage, PLAN_KEY, c, (err) => console.warn('localStorage is unavailable — the connection will not persist.', err))
}

/** Forgetting on purpose also stops the page from copying the chat's connection again. */
export function forgetPlanConnection(): void {
  clearOwnConnection(localStorage, PLAN_KEY)
  markPlanSettingsShared()
}

/** The saved connection, or on the first start a copy of the chat page's (saved, as if it had been entered here). */
export function loadOrSeedPlanConnection(): WriteConnection | undefined {
  const saved = loadPlanConnection()
  if (saved) return saved
  const found = planConnectionFromChat()
  if (found) savePlanConnection(found)
  return loadPlanConnection()
}
