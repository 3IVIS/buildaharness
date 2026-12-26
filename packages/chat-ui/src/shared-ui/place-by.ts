const EDGE = 8

/**
 * Where a small popup opened from `anchor` goes so that all of it is inside the window: under it where there is room, else over it, as wide as
 * `width` or the window allows. For `position: fixed`. With `clear` it goes over that box instead (the field the button belongs to), so the
 * popup never covers it.
 */
export function placeBy(anchor: Element, width: number, clear?: Element | null): { left: number; width: number; top: number | 'auto'; bottom: number | 'auto'; right: 'auto'; maxWidth: number; maxHeight: number } {
  const at = anchor.getBoundingClientRect()
  const view = document.documentElement
  const vw = view.clientWidth || window.innerWidth
  const vh = view.clientHeight || window.innerHeight
  const wide = Math.min(width, vw - 2 * EDGE)
  const left = Math.max(EDGE, Math.min(at.left, vw - wide - EDGE))
  const under = vh - at.bottom - 2 * EDGE
  const edge = clear ? clear.getBoundingClientRect().top : at.top
  const over = edge - 2 * EDGE
  const above = clear ? true : under < 220 && over > under
  return { left, width: wide, maxWidth: wide, right: 'auto', top: above ? 'auto' : at.bottom + 6, bottom: above ? vh - edge + 6 : 'auto', maxHeight: Math.max(120, above ? over : under) }
}

/**
 * Slides a popup drawn beside its button back inside the window, and inside any box that scrolls it, so opening one never scrolls the page sideways.
 */
export function keepInside(popup: HTMLElement): void {
  popup.style.translate = ''
  const at = popup.getBoundingClientRect()
  let left = 0
  let right = document.documentElement.clientWidth || window.innerWidth
  // A fixed popup is not cut by the boxes around it.
  for (let box = getComputedStyle(popup).position === 'fixed' ? null : popup.parentElement; box && box !== document.body; box = box.parentElement) {
    const x = getComputedStyle(box).overflowX
    if (!x || x === 'visible') continue
    const r = box.getBoundingClientRect()
    left = Math.max(left, r.left)
    right = Math.min(right, r.right)
  }
  const by = at.right > right ? Math.max(left - at.left, right - EDGE - at.right) : at.left < left ? left + EDGE - at.left : 0
  if (by) popup.style.translate = `${Math.round(by)}px 0`
}
