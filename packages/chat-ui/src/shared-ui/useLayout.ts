import { useEffect, useState } from 'react'
import { DEFAULT_LAYOUT_METRICS, layoutFromMedia, type LayoutMode } from '@buildaharness/runtime'

/** Where nothing can tell the width (no matchMedia), the screen is taken to be a desktop one. */
export const currentLayout = (): LayoutMode => (window.matchMedia ? layoutFromMedia((q) => window.matchMedia(q).matches) : 'desktop')

const WIDTHS = [DEFAULT_LAYOUT_METRICS.tabletMin, DEFAULT_LAYOUT_METRICS.desktopMin]

/** Phone, tablet or desktop, followed as the window changes. */
export function useLayout(): LayoutMode {
  const [layout, setLayout] = useState(currentLayout)
  useEffect(() => {
    if (!window.matchMedia) return
    const queries = WIDTHS.map((w) => window.matchMedia(`(min-width: ${w}px)`))
    const read = (): void => setLayout(currentLayout())
    queries.forEach((q) => q.addEventListener?.('change', read))
    return () => queries.forEach((q) => q.removeEventListener?.('change', read))
  }, [])
  return layout
}
