import { markPlanSettingsShared, PLAN_KEY, planConnectionFromChat } from '../shared-settings'
import { pageConnection } from '../shared-ui/page-connection'

/** Plan's own model connection, in the same shape as Write's and kept apart from it and from the Chat page's. */
export const { load: loadPlanConnection, save: savePlanConnection, saveOrThrow: savePlanConnectionOrThrow, forget: forgetPlanConnection, loadOrSeed: loadOrSeedPlanConnection } =
  pageConnection(PLAN_KEY, planConnectionFromChat, markPlanSettingsShared)
