import { describe, it, expect } from 'vitest'
import { placeBy } from './place-by'

const at = (left: number, top: number): Element => ({ getBoundingClientRect: () => ({ left, top, right: left + 40, bottom: top + 30 }) }) as unknown as Element

describe('where a popup goes', () => {
  it('stays inside the window from a button at its right edge', () => {
    const p = placeBy(at(window.innerWidth - 40, 10), 300)
    expect(p.left + p.width).toBeLessThanOrEqual(window.innerWidth - 8)
    expect(p.top).toBe(46)
  })
  it('opens upwards from a button at the foot of the window', () => {
    const p = placeBy(at(0, window.innerHeight - 40), 300)
    expect(p.top).toBe('auto')
    expect(p.left).toBe(8)
  })
  it('goes over the box it must not cover, even where there is room under the button', () => {
    const p = placeBy(at(100, 300), 300, { getBoundingClientRect: () => ({ top: 200 }) } as unknown as Element)
    expect(p.top).toBe('auto')
    expect(p.bottom).toBe(window.innerHeight - 200 + 6)
  })
})
