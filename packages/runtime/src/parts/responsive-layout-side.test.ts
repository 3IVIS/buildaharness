import { describe, expect, it } from 'vitest'
import { pickSideTab, sideRoom, sideTabOn } from './responsive-layout'

// A map editor: the map is the main pane, legends and layers are side panels.
const FIXED = ['map']

describe('side panel beside a main pane', () => {
  it('leaves the main pane its width and never gives negative room', () => {
    expect(sideRoom({ area: 1200, taken: [80, 300], keep: 320 })).toBe(500)
    expect(sideRoom({ area: 500, taken: [80, 300], keep: 320 })).toBe(0)
  })

  it('opens a tab, closes it on a second click only when wide', () => {
    const open = pickSideTab({ tab: 'map', open: false }, 'layers', { wide: true, fixed: FIXED })
    expect(open).toEqual({ tab: 'layers', open: true })
    expect(pickSideTab(open, 'layers', { wide: true, fixed: FIXED })).toEqual({ tab: 'layers', open: false })
    expect(pickSideTab(open, 'layers', { wide: false, fixed: FIXED })).toEqual(open)
    expect(pickSideTab(open, 'legend', { wide: true, fixed: FIXED })).toEqual({ tab: 'legend', open: true })
  })

  it('picking a fixed pane leaves the panel as it was', () => {
    expect(pickSideTab({ tab: 'layers', open: true }, 'map', { wide: true, fixed: FIXED })).toEqual({ tab: 'map', open: true })
    expect(sideTabOn({ tab: 'map', open: false }, 'map', FIXED)).toBe(true)
    expect(sideTabOn({ tab: 'layers', open: false }, 'layers', FIXED)).toBe(false)
    expect(sideTabOn({ tab: 'layers', open: true }, 'legend', FIXED)).toBe(false)
  })
})
