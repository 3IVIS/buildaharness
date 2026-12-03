// Menus of adjustments a person can ask for in a chat: categories, each holding aspects with options, offered as "Aspect: option"
// suggestions and turned into an ordinary chat message. The menu data and the wording of the message are the app's; the rules are here.

export interface MenuItem<G extends string = string, K extends string = string> {
  id: string
  label: string
  options: string[]
  group: G
  kind: K
}

/** The id of a label: lower case, runs of other characters as one dash, none at the ends. */
export const menuSlug = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** One item from a label and its options written as "one|two|three". The kind is `defaultKind` unless given. */
export function menuItem<G extends string, K extends string>(label: string, options: string, group: G, kind: K): MenuItem<G, K> {
  return { id: menuSlug(label), label, options: options.split('|').map((o) => o.trim()), group, kind }
}

/** The words of the message an adjustment turns into. */
export interface MenuWording<G extends string, K extends string> {
  /** A chosen aspect and value; any aspect and any value are accepted, listed or not. */
  aspect(aspect: string, value: string, kind: K): string
  /** Free words typed in a category's field (`group` is absent for "something else"). */
  free(text: string, group: G | undefined): string
}

export interface Menus<G extends string, K extends string> {
  find(id: string): MenuItem<G, K> | undefined
  /** The suggestions of a category, each one "Aspect: option". */
  choices(group: G): string[]
  /** The chat message an adjustment turns into. */
  instruction(aspect: string, value: string, kind: K): string
  /**
   * What the person typed in a category's field. A suggestion ("Tone of voice: Witty", or its aspect with a value of their own) keeps its
   * aspect; any other words are taken as the request itself.
   */
  fromText(group: G | undefined, text: string): string
}

export function createMenus<G extends string, K extends string>(items: readonly MenuItem<G, K>[], wording: MenuWording<G, K>): Menus<G, K> {
  return {
    find: (id) => items.find((x) => x.id === id),
    choices: (group) => items.filter((x) => x.group === group).flatMap((x) => x.options.map((o) => `${x.label}: ${o}`)),
    instruction: (aspect, value, kind) => wording.aspect(aspect.trim(), value.trim(), kind),
    fromText(group, text) {
      const t = text.trim()
      const colon = t.indexOf(':')
      if (group && colon > 0) {
        const item = items.find((x) => x.group === group && x.label.toLowerCase() === t.slice(0, colon).trim().toLowerCase())
        if (item && t.slice(colon + 1).trim()) return wording.aspect(item.label, t.slice(colon + 1).trim(), item.kind)
      }
      return wording.free(t, group)
    },
  }
}
