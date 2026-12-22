import { describe, expect, it } from 'vitest'
import {
  addTreeItem,
  flattenTree,
  indentTreeItem,
  moveTreeItem,
  numberTree,
  outdentTreeItem,
  removeTreeItem,
  rollUpTree,
  treeAncestors,
  treeChildren,
  treeProblems,
  treeSubtree,
  type TreeItem,
  type TreeResult,
} from './work-tree'

// A neutral example: folders of a recipe book.
interface Recipe extends TreeItem {
  name: string
  minutes?: number
}

const recipe = (id: string, order: number, parentId?: string, minutes?: number): Recipe => ({
  id,
  order,
  name: id.toUpperCase(),
  ...(parentId === undefined ? {} : { parentId }),
  ...(minutes === undefined ? {} : { minutes }),
})

// a ─ b, c ─ d ; e
const book: Recipe[] = [recipe('a', 0), recipe('b', 0, 'a', 5), recipe('c', 1, 'a'), recipe('d', 0, 'c', 7), recipe('e', 1, undefined, 2)]

const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}
freeze(book)

const ok = <T extends TreeItem>(result: TreeResult<T>): T[] => {
  if (!result.ok) throw new Error(result.reason)
  return result.items
}
const shape = (items: readonly TreeItem[]) => flattenTree(items).map((e) => `${'.'.repeat(e.depth)}${e.item.id}`).join(' ')

describe('work tree', () => {
  it('reads the tree in order, with numbers, ancestors and subtrees', () => {
    expect(shape(book)).toBe('a .b .c ..d e')
    expect(numberTree(book)).toEqual({ a: '1', b: '1.1', c: '1.2', d: '1.2.1', e: '2' })
    expect(treeAncestors(book, 'd')).toEqual(['c', 'a'])
    expect(treeSubtree(book, 'c').map((i) => i.id)).toEqual(['c', 'd'])
    expect(treeSubtree(book, 'zz')).toEqual([])
    expect(treeChildren(book, 'a').map((i) => i.id)).toEqual(['b', 'c'])
    expect(treeProblems(book)).toEqual([])
  })

  it('adds at a place and clamps the index', () => {
    expect(shape(ok(addTreeItem(book, recipe('f', 99), { parentId: 'a', index: 1 })))).toBe('a .b .f .c ..d e')
    expect(shape(ok(addTreeItem(book, recipe('f', 99, 'a'))))).toBe('a .b .c ..d e f')
    expect(shape(ok(addTreeItem(book, recipe('f', 0), { index: -4 })))).toBe('f a .b .c ..d e')
    expect(addTreeItem(book, recipe('b', 0))).toEqual({ ok: false, reason: 'duplicate_id' })
    expect(addTreeItem(book, recipe('f', 0), { parentId: 'zz' })).toEqual({ ok: false, reason: 'no_such_parent' })
  })

  it('moves a subtree and refuses a move under itself', () => {
    const moved = ok(moveTreeItem(book, 'c', { index: 0 }))
    expect(shape(moved)).toBe('c .d a .b e')
    expect(treeChildren(moved).map((i) => i.order)).toEqual([0, 1, 2])
    expect(moveTreeItem(book, 'a', { parentId: 'a' })).toEqual({ ok: false, reason: 'under_itself' })
    expect(moveTreeItem(book, 'a', { parentId: 'd' })).toEqual({ ok: false, reason: 'under_itself' })
    expect(moveTreeItem(book, 'a', { parentId: 'zz' })).toEqual({ ok: false, reason: 'no_such_parent' })
    expect(moveTreeItem(book, 'zz', {})).toEqual({ ok: false, reason: 'no_such_item' })
  })

  it('indents and outdents', () => {
    expect(shape(ok(indentTreeItem(book, 'e')))).toBe('a .b .c ..d .e')
    expect(indentTreeItem(book, 'a')).toEqual({ ok: false, reason: 'no_previous_sibling' })
    const out = ok(outdentTreeItem(book, 'b'))
    expect(shape(out)).toBe('a .c ..d b e')
    expect('parentId' in out.find((i) => i.id === 'b')!).toBe(false)
    expect(shape(ok(outdentTreeItem(book, 'd')))).toBe('a .b .c .d e')
    expect(outdentTreeItem(book, 'e')).toEqual({ ok: false, reason: 'at_top_level' })
  })

  it('removes an item with everything below it', () => {
    const result = removeTreeItem(book, 'a')
    expect(result).toMatchObject({ ok: true, removed: ['a', 'b', 'c', 'd'] })
    if (result.ok) expect(result.items).toEqual([recipe('e', 0, undefined, 2)])
    expect(removeTreeItem(book, 'zz')).toEqual({ ok: false, reason: 'no_such_item' })
  })

  it('leaves the input and unchanged items alone', () => {
    const before = structuredClone(book)
    const moved = ok(moveTreeItem(book, 'e', { index: 0 }))
    expect(book).toEqual(before)
    expect(moved.find((i) => i.id === 'd')).toBe(book[3])
  })

  it('rolls values up from the leaves without asking a parent', () => {
    const totals = rollUpTree(
      book,
      (r) => {
        expect(['a', 'c']).not.toContain(r.id)
        return r.minutes ?? 0
      },
      (values) => values.reduce((sum, v) => sum + v, 0),
    )
    expect(totals).toEqual({ a: 12, b: 5, c: 7, d: 7, e: 2 })
  })

  it('names what makes a list not a tree, and reading it still ends', () => {
    const broken = [recipe('a', 0, 'b'), recipe('b', 0, 'a'), recipe('c', 0, 'zz'), recipe('c', 1)]
    expect(treeProblems(broken)).toEqual([
      { id: 'c', problem: 'duplicate_id' },
      { id: 'a', problem: 'circle' },
      { id: 'b', problem: 'circle' },
      { id: 'c', problem: 'missing_parent' },
    ])
    expect(treeAncestors(broken, 'a')).toEqual(['b'])
    expect(treeSubtree(broken, 'a').map((i) => i.id)).toEqual(['a', 'b'])
  })

  it('stays a tree through random operation sequences', () => {
    let seed = 7
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    const refused = new Set<string>()
    for (let run = 0; run < 40; run++) {
      let items: Recipe[] = []
      let next = 0
      for (let step = 0; step < 150; step++) {
        const pick = () => (items.length && random(10) ? items[random(items.length)]!.id : 'missing')
        const place = { parentId: random(3) ? pick() : undefined, index: random(8) - 1 }
        const kind = random(5)
        const before = structuredClone(items)
        const result: TreeResult<Recipe> =
          kind === 0 ? addTreeItem(items, recipe(`r${next++}`, 0), place)
          : kind === 1 ? moveTreeItem(items, pick(), place)
          : kind === 2 ? indentTreeItem(items, pick())
          : kind === 3 ? outdentTreeItem(items, pick())
          : random(3) ? addTreeItem(items, recipe(`r${next++}`, 0), place)
          : removeTreeItem(items, pick())
        expect(items).toEqual(before)
        if (!result.ok) {
          refused.add(result.reason)
          continue
        }
        if (kind !== 0 && kind !== 4) expect(result.items.map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort())
        items = result.items
        expect(treeProblems(items)).toEqual([])
        expect(flattenTree(items)).toHaveLength(items.length)
        for (const parent of new Set(items.map((i) => i.parentId))) {
          const orders = treeChildren(items, parent).map((i) => i.order)
          expect(orders).toEqual(orders.map((_, i) => i))
        }
      }
    }
    // The sequences did reach the refusals, the move under itself among them.
    expect([...refused]).toEqual(expect.arrayContaining(['under_itself', 'no_previous_sibling', 'at_top_level']))
  })
})
