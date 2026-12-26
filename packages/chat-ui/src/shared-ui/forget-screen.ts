import { dropDraft, dropDrafts } from './drafts'
import { resetChatSessions } from './useChatColumn'

/** What the page itself holds for a screen, besides that screen's stored data: its chat in memory, what was typed and not saved, and its pane widths. Part of every "delete all". */
export function forgetScreen(app: 'chat' | 'write' | 'email' | 'plan' | 'routines'): void {
  resetChatSessions(app)
  dropDrafts(`${app}:`)
  dropDraft(`composer:${app}`)
  dropDrafts(`running:${app}`)
  for (const pane of ['panelWidth', 'chatWidth']) {
    try { window.localStorage.removeItem(`aielia.${app}.${pane}`) } catch { /* nothing was stored */ }
  }
}
