const EDGE = 8

/**
 * Where a small popup opened from `anchor` goes so that all of it is inside the window: under it where there is room, else over it, as wide as
 * `width` or the window allows. For `position: fixed`.
 */
export function placeBy(anchor: Element, width: number): { left: number; width: number; top: number | 'auto'; bottom: number | 'auto'; right: 'auto'; maxWidth: number; maxHeight: number } {
  const at = anchor.getBoundingClientRect()
  const view = document.documentElement
  const vw = view.clientWidth || window.innerWidth
  const vh = view.clientHeight || window.innerHeight
  const wide = Math.min(width, vw - 2 * EDGE)
  const left = Math.max(EDGE, Math.min(at.left, vw - wide - EDGE))
  const under = vh - at.bottom - 2 * EDGE
  const over = at.top - 2 * EDGE
  const above = under < 220 && over > under
  return { left, width: wide, maxWidth: wide, right: 'auto', top: above ? 'auto' : at.bottom + 6, bottom: above ? vh - at.top + 6 : 'auto', maxHeight: Math.max(120, above ? over : under) }
}
