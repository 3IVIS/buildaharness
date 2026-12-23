import { markRoutinesSettingsShared, ROUTINES_KEY, routinesConnectionFromChat } from '../shared-settings'
import { pageConnection } from '../shared-ui/page-connection'

/** Routines' own model connection, kept apart from the other pages'. */
export const routinesConnection = pageConnection(ROUTINES_KEY, routinesConnectionFromChat, markRoutinesSettingsShared)
