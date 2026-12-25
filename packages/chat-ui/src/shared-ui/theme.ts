import { CHAT_KEY } from '../shared-settings'

/** The Theme setting of Chat's Settings: `data-theme` on the page is what the palette reads; "System" leaves it to the device. */
export function applyTheme(theme: unknown): void {
  const root = document.documentElement
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme
  else delete root.dataset.theme
}

/** The saved choice, for a page before its settings are read, and for the other screens served from the same place. */
export function applyStoredTheme(): void {
  try {
    applyTheme((JSON.parse(localStorage.getItem(CHAT_KEY) ?? '{}') as { theme?: unknown }).theme)
  } catch {
    // nothing saved that can be read: the device's own theme stands
  }
}
