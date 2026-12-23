import { createConnectionSharing } from '@buildaharness/runtime'
import type { AssistantConfig } from '@buildaharness/aielia'
import type { WriteConnection } from './write/write-config'

/**
 * /chat and /write are served from the same origin and keep their settings apart. When one of them has a model connection and the other
 * has none yet, the other starts from a copy of it (once: after that each is changed and cleared on its own). A page that already has
 * its own connection is never touched. Search key, page-reading proxy and GitHub token travel with the connection.
 *
 * The copying is the shared `createConnectionSharing`; this file is Aielia's keys, its providers and the browser's storage behind it.
 */
export const CHAT_KEY = 'buildaharness.personal-assistant.config'
export const WRITE_KEY = 'aielia-write.connection'
/** Set once a copy was made, or the writer cleared Write's connection on purpose, so a cleared page does not fill itself again. */
export const SEEDED_KEY = 'aielia.settings-shared'

// `localStorage` is reached inside each call, so a missing or blocked one is the shared part's "nothing found", never a throw here.
const sharing = createConnectionSharing({
  store: { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  chatKey: CHAT_KEY,
  otherKey: WRITE_KEY,
  seededKey: SEEDED_KEY,
  providers: ['anthropic', 'openai', 'openrouter', 'deepseek'],
})

export const markSettingsShared = (): void => sharing.markShared()

/** The model connection and search key in the chat page's saved settings, in Write's shape; undefined when the chat page has none. */
export function connectionFromChat(chat: Partial<AssistantConfig> | Record<string, unknown> | undefined): WriteConnection | undefined {
  return sharing.connectionFromChat(chat as Record<string, unknown> | undefined)
}

/** Write's first start: a copy of the chat page's connection, if there is one and Write has never been set up or cleared. */
export const writeConnectionFromChat = (): WriteConnection | undefined => sharing.connectionFromChatOnce()

export const PLAN_KEY = 'aielia-plan.connection'
export const PLAN_SEEDED_KEY = 'aielia-plan.settings-shared'

/** Each later page's copying has its own marker, so having seeded or cleared one does not stop another from being seeded. */
const pageSharing = (otherKey: string, seededKey: string) => createConnectionSharing({
  store: { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  chatKey: CHAT_KEY,
  otherKey,
  seededKey,
  providers: ['anthropic', 'openai', 'openrouter', 'deepseek'],
})

const planSharing = pageSharing(PLAN_KEY, PLAN_SEEDED_KEY)

export const markPlanSettingsShared = (): void => planSharing.markShared()
/** Plan's first start: a copy of the chat page's connection, on the same terms as Write's. */
export const planConnectionFromChat = (): WriteConnection | undefined => planSharing.connectionFromChatOnce()

export const ROUTINES_KEY = 'aielia-routines.connection'
export const ROUTINES_SEEDED_KEY = 'aielia-routines.settings-shared'
const routinesSharing = pageSharing(ROUTINES_KEY, ROUTINES_SEEDED_KEY)
export const markRoutinesSettingsShared = (): void => routinesSharing.markShared()
export const routinesConnectionFromChat = (): WriteConnection | undefined => routinesSharing.connectionFromChatOnce()

/** The chat page's first start: a copy of Write's connection, if the chat page has no connection of its own. */
export const seedChatFromWrite = (): void => sharing.seedChatFromOther()
