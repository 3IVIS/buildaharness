import { pageConnection } from '../shared-ui/page-connection'
import { markSettingsShared, WRITE_KEY, writeConnectionFromChat } from '../shared-settings'

/** Write's own model connection: its own storage and its own screen, so it and the Chat page can be set up, changed and cleared on their own. */
export const { load: loadConnection, save: saveConnection, forget: forgetConnection, loadOrSeed: loadOrSeedConnection } =
  pageConnection(WRITE_KEY, writeConnectionFromChat, markSettingsShared)
