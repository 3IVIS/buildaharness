import { focusIsAdrift } from '../shared-ui/focus-keeper'

/**
 * What had the keyboard is about to leave the page (a ticked row, a removed line, a closed panel): once it has, the first of `find` that
 * exists takes the focus, so it does not fall to the top of the page. Nothing happens while the focus is still somewhere.
 */
export function keepFocus(...find: (() => Element | null | undefined)[]): void {
  setTimeout(() => {
    // The page may be gone by now (a test environment torn down).
    if (typeof document === 'undefined' || !focusIsAdrift()) return
    for (const f of find) {
      const el = f() as HTMLElement | null | undefined
      if (el) return el.focus()
    }
  }, 50)
}

/**
 * Where a task shows in the view that is open, at a place that does not choose it again: its row's menu in the outline (focusing the title
 * would reopen what was just closed), its box in the graph or its name beside the bars.
 */
export const taskElement = (id: string): Element | null => {
  const at = CSS.escape(id)
  return document.querySelector(`[data-title="${at}"]`)?.closest('li')?.querySelector(':scope > .outline__menu > summary')
    ?? document.querySelector(`[data-box="${at}"] .graph__name, [data-task="${at}"]`)
}

export const viewButton = (): Element | null => document.querySelector('.view-tabs__tab[aria-pressed="true"]')
