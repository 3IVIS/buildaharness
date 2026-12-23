// Responsive layout: which layout a width gets and where the panes go. Pure, so each state tests without a browser.
export type LayoutMode = 'phone' | 'tablet' | 'desktop'

export interface LayoutMetrics {
  /** A tablet from this width. */
  tabletMin: number
  /** A desktop from this width. */
  desktopMin: number
  /** Side column (chat) default, minimum and maximum width. */
  sideDefault: number
  sideMin: number
  sideMax: number
  /** Folder rail widths, collapsed and open. */
  railCollapsed: number
  railOpen: number
  /** Below this width the reader goes under the list instead of beside it. */
  readerBesideMin: number
}

/** The Email page's numbers (Write's two breakpoints, 640 and 960). */
export const DEFAULT_LAYOUT_METRICS: LayoutMetrics = {
  tabletMin: 640, desktopMin: 960, sideDefault: 340, sideMin: 260, sideMax: 640, railCollapsed: 48, railOpen: 220, readerBesideMin: 720,
}

export function layoutFor(width: number, m: LayoutMetrics = DEFAULT_LAYOUT_METRICS): LayoutMode {
  return width >= m.desktopMin ? 'desktop' : width >= m.tabletMin ? 'tablet' : 'phone'
}

/** The layout from a media-query test, so a test that supplies only `matches` drives it. No test reads as a phone. */
export function layoutFromMedia(matches: ((query: string) => boolean) | undefined, m: LayoutMetrics = DEFAULT_LAYOUT_METRICS): LayoutMode {
  if (!matches) return 'phone'
  if (matches(`(min-width: ${m.desktopMin}px)`)) return 'desktop'
  if (matches(`(min-width: ${m.tabletMin}px)`)) return 'tablet'
  return 'phone'
}

/** The side column's width kept between its limits and within the room there is. */
export const clampSide = (px: number, room = Infinity, m: LayoutMetrics = DEFAULT_LAYOUT_METRICS): number => Math.round(Math.min(Math.max(px, m.sideMin), Math.max(m.sideMin, Math.min(m.sideMax, room))))

/** Where the reader goes: beside the list when the area is wide enough, otherwise below it; on a phone it replaces the list. */
export function readerPlacement(mode: LayoutMode, viewportWidth: number, sideWidth: number, railPinned: boolean, m: LayoutMetrics = DEFAULT_LAYOUT_METRICS): 'beside' | 'below' | 'replace' {
  if (mode === 'phone') return 'replace'
  const side = mode === 'desktop' ? sideWidth : 0 // a tablet's side column is a slide-over, it takes no room
  const rail = railPinned ? m.railOpen : m.railCollapsed
  return viewportWidth - side - (mode === 'desktop' ? rail : 0) >= m.readerBesideMin ? 'beside' : 'below'
}

/** The room a side column may take: the area less the widths already taken and the width kept for the main pane. Never negative. */
export function sideRoom(o: { area: number; taken?: readonly number[]; keep: number }): number {
  return Math.max(0, o.area - (o.taken ?? []).reduce((sum, w) => sum + w, 0) - o.keep)
}

/** A rail beside its panel: the tab picked last, and whether the panel is open. */
export interface SideTabState { tab: string; open: boolean }

/**
 * The rail after a click. A tab opens its panel; where panes sit side by side (`wide`), clicking the open tab again closes it. A tab in
 * `fixed` has a pane of its own (the main text, the chat), so picking it leaves the panel as it was.
 */
export function pickSideTab(s: SideTabState, id: string, o: { wide: boolean; fixed?: readonly string[] }): SideTabState {
  if (o.fixed?.includes(id)) return { tab: id, open: s.open }
  if (o.wide && s.tab === id && s.open) return { tab: s.tab, open: false }
  return { tab: id, open: true }
}

/** Whether a rail button shows as on: its tab is picked and there is something of it to see. */
export function sideTabOn(s: SideTabState, id: string, fixed: readonly string[] = []): boolean {
  return s.tab === id && (s.open || fixed.includes(id))
}
