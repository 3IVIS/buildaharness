/**
 * Layout states of the Email page, rebased on Write's two breakpoints (640 and 960 px): a phone below 640, a tablet from 640, a desktop from 960.
 * The functions are the runtime responsive_layout part (queue item 22); this file keeps the Email page's names and numbers.
 */
import { clampSide, DEFAULT_LAYOUT_METRICS, layoutFor as layoutForWidth, layoutFromMedia, readerPlacement as placeReader, type LayoutMode } from '@buildaharness/runtime'

export type { LayoutMode }
export type PhonePanel = 'email' | 'todo' | 'aielia'

export const TABLET_MIN = DEFAULT_LAYOUT_METRICS.tabletMin
export const DESKTOP_MIN = DEFAULT_LAYOUT_METRICS.desktopMin
/** The Aielia column: about 340 px, resizable between these limits. */
export const CHAT_DEFAULT = DEFAULT_LAYOUT_METRICS.sideDefault
export const CHAT_MIN = DEFAULT_LAYOUT_METRICS.sideMin
export const CHAT_MAX = DEFAULT_LAYOUT_METRICS.sideMax
/** The folder rail is an icon strip when collapsed and a tree when open. */
export const RAIL_COLLAPSED = DEFAULT_LAYOUT_METRICS.railCollapsed
export const RAIL_OPEN = DEFAULT_LAYOUT_METRICS.railOpen
/** Below this width the mail area puts the reader under the list instead of beside it. */
export const READER_BESIDE_MIN = DEFAULT_LAYOUT_METRICS.readerBesideMin

export const layoutFor = (width: number): LayoutMode => layoutForWidth(width)

/** Read the mode from matchMedia, so a test that mocks only matchMedia drives the layout. No matchMedia reads as a phone, as in Write. */
export function layoutNow(): LayoutMode {
  if (typeof window === 'undefined' || !window.matchMedia) return 'phone'
  return layoutFromMedia((q) => window.matchMedia(q).matches)
}

export const clampChat = (px: number, room = Infinity): number => clampSide(px, room)

/** Where the reader goes: beside the list when the mail area is wide enough, otherwise below it. On a phone the reader replaces the list. */
export const readerPlacement = (mode: LayoutMode, viewportWidth: number, chatWidth: number, railPinned: boolean): 'beside' | 'below' | 'replace' => placeReader(mode, viewportWidth, chatWidth, railPinned)
