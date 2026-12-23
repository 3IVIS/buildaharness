import { describe, expect, it } from 'vitest'
import { dropPlace, dropZone, outlineAfter, outlineCommand, outlineRows, outlineStep } from './outline-edit'
import { moveTreeItem, numberTree } from './work-tree'
import type { TreeItem } from './work-tree'

const at = (id: string, order: number, parentId?: string): TreeItem => ({ id, order, ...(parentId && { parentId }) })
// soup(stock, chop), bread, salad
const items = [at('soup', 0), at('stock', 0, 'soup'), at('chop', 1, 'soup'), at('bread', 1), at('salad', 2)]

const moved = (dragged: string, target: string, zone: 'before' | 'inside' | 'after', closed = new Set<string>()) => {
  const place = dropPlace(items, dragged, target, zone, closed)
  if (!place) return undefined
  const done = moveTreeItem(items, dragged, place)
  return done.ok ? numberTree(done.items) : undefined
}

describe('outline editing', () => {
  it('shows the rows, leaving out what is below a closed item', () => {
    expect(outlineRows(items).map((r) => [r.item.id, r.depth])).toEqual([['soup', 0], ['stock', 1], ['chop', 1], ['bread', 0], ['salad', 0]])
    const rows = outlineRows(items, new Set(['soup', 'bread']))
    expect(rows.map((r) => r.item.id)).toEqual(['soup', 'bread', 'salad'])
    expect(rows.map((r) => r.closed)).toEqual([true, false, false])
  })

  it('reads keys, leaving the text field its own', () => {
    expect(outlineCommand({ key: 'Tab', shiftKey: true })).toBe('outdent')
    expect(outlineCommand({ key: 'ArrowUp', altKey: true })).toBe('move_up')
    expect(outlineCommand({ key: 'Backspace' }, { text: 'a' })).toBeUndefined()
    expect(outlineCommand({ key: 'Backspace' }, { text: '' })).toBe('remove')
    expect(outlineCommand({ key: 'z', metaKey: true }, { text: 'a', edited: true })).toBeUndefined()
    expect(outlineCommand({ key: 'Z', ctrlKey: true, shiftKey: true })).toBe('redo')
    expect(outlineCommand({ key: 'a' })).toBeUndefined()
  })

  it('moves a step among siblings only', () => {
    expect(outlineStep(items, 'bread', -1)).toEqual({ parentId: undefined, index: 0 })
    expect(outlineStep(items, 'stock', -1)).toBeUndefined()
    expect(outlineStep(items, 'salad', 1)).toBeUndefined()
  })

  it('puts a new item after a row, or first inside an open parent', () => {
    expect(outlineAfter(items, 'soup')).toEqual({ parentId: 'soup', index: 0 })
    expect(outlineAfter(items, 'soup', new Set(['soup']))).toEqual({ parentId: undefined, index: 1 })
    expect(outlineAfter(items, 'chop')).toEqual({ parentId: 'soup', index: 2 })
  })

  it('places a drop', () => {
    expect([dropZone(1, 40), dropZone(20, 40), dropZone(39, 40)]).toEqual(['before', 'inside', 'after'])
    expect(moved('salad', 'soup', 'before')).toMatchObject({ salad: '1', soup: '2' })
    expect(moved('salad', 'bread', 'inside')).toMatchObject({ salad: '2.1' })
    expect(moved('salad', 'soup', 'after')).toMatchObject({ salad: '1.1', stock: '1.2' })
    expect(moved('salad', 'soup', 'after', new Set(['soup']))).toMatchObject({ salad: '2' })
    expect(moved('stock', 'chop', 'after')).toMatchObject({ chop: '1.1', stock: '1.2' })
  })

  it('refuses a drop on or below itself and one that changes nothing', () => {
    expect(dropPlace(items, 'soup', 'chop', 'inside')).toBeUndefined()
    expect(dropPlace(items, 'soup', 'soup', 'before')).toBeUndefined()
    expect(dropPlace(items, 'bread', 'salad', 'before')).toBeUndefined()
  })
})
