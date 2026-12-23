// The commands of a screen: which one a key press means, and which ones a typed piece of text leaves in the list. One table drives the single-key
// shortcuts, the "?" list and the command palette, so they cannot disagree. No `node:*`, no DOM: the screen passes what it read from the event.

export interface KeyCommand {
  id: string
  /** What the list shows. */
  label: string
  /** A single character as the keyboard produces it ("e", "#", "?"), or "Escape". Absent: only in the palette. */
  key?: string
}

export interface KeyPress {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  /** True when the person is typing in a field, or a dialog is up: single keys then belong to it. */
  typing?: boolean
}

/** Ctrl+K or Cmd+K opens the palette, from anywhere (also while typing). */
export const opensPalette = (e: KeyPress): boolean => (!!e.ctrlKey || !!e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k'

/** The command a key press asks for. Modified keys and keys typed into a field ask for none. */
export function commandForKey<C extends KeyCommand>(commands: readonly C[], e: KeyPress): C | undefined {
  if (e.typing || e.ctrlKey || e.metaKey || e.altKey) return undefined
  return commands.find((c) => c.key === e.key)
}

/** The commands whose name holds every typed word. This finds a command by its own name; it does not read what a person means. */
export function filterCommands<C extends KeyCommand>(commands: readonly C[], query: string): C[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return commands.filter((c) => words.every((w) => c.label.toLowerCase().includes(w)))
}
