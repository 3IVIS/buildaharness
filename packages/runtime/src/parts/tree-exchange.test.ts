import { describe, expect, it } from 'vitest'
import { freshIds, readJsonText, readMarkdownList, treeFromDepths, writeCsv, writeMarkdownList } from './tree-exchange'
import type { MarkdownList } from './tree-exchange'

// A neutral example: a recipe book, chapters and recipes.
const KEYS = { header: ['author'], item: ['serves', 'note'], text: 'note' }

describe('tree_exchange', () => {
  it('writes a list that reads back the same', () => {
    const list: MarkdownList = {
      heading: 'Recipes',
      header: [{ key: 'author', value: 'Sam' }],
      entries: [
        { title: 'Soups', depth: 0, fields: [] },
        { title: '[x] not a box: a\\b\nsecond', depth: 1, checked: false, fields: [{ key: 'serves', value: '4' }, { key: 'note', value: '- not an item' }] },
        { title: '', depth: 0, checked: true, fields: [] },
      ],
    }
    const read = readMarkdownList(writeMarkdownList(list), KEYS)
    expect(read).toMatchObject({ ok: true, ...list })
  })

  it('keeps an unknown indented line as text and refuses what it cannot place, with the line', () => {
    const read = readMarkdownList('1. Stew\n     Slow: very\n', KEYS)
    expect(read.ok && read.entries[0]!.fields).toEqual([{ key: 'note', value: 'Slow: very', line: 2 }])
    expect(readMarkdownList('- a\nloose text', KEYS)).toEqual({ ok: false, line: 2, reason: 'unreadable_line' })
    expect(readMarkdownList('intro\n- a', KEYS)).toEqual({ ok: false, line: 1, reason: 'unreadable_line' })
    expect(readMarkdownList('- a\n    - b\n  - c', KEYS)).toEqual({ ok: false, line: 3, reason: 'bad_indent' })
  })

  it('places items by depth', () => {
    expect(treeFromDepths([0, 1, 2, 1, 0], ['a', 'b', 'c', 'd', 'e'])).toEqual([
      { id: 'a', order: 0 },
      { id: 'b', parentId: 'a', order: 0 },
      { id: 'c', parentId: 'b', order: 0 },
      { id: 'd', parentId: 'a', order: 1 },
      { id: 'e', order: 1 },
    ])
  })

  it('keeps free ids and replaces taken ones without collisions', () => {
    let n = 0
    const ids = freshIds(['r1', 'r2', 'r3'], ['r1'], (used) => {
      do n++
      while (used.includes(`r${n}`))
      return `r${n}`
    })
    expect([...ids]).toEqual([['r1', 'r4'], ['r2', 'r2'], ['r3', 'r3']])
  })

  it('quotes CSV and disarms formulas', () => {
    expect(writeCsv(['name', 'n'], [['=1+1', -2], ['a,"b"', undefined], ['-3', '@x']])).toBe('name,n\r\n\'=1+1,-2\r\n"a,""b""",\r\n-3,\'@x\r\n')
  })

  it('gives the line where JSON stops', () => {
    expect(readJsonText('{"a": [1, true, "x"]}')).toEqual({ ok: true, value: { a: [1, true, 'x'] } })
    expect(readJsonText('{\n"a": 1,\n}')).toEqual({ ok: false, line: 3 })
    expect(readJsonText('[1,\n2\n3]')).toEqual({ ok: false, line: 3 })
    expect(readJsonText('{\n"a": "open\n}')).toEqual({ ok: false, line: 2 })
    expect(readJsonText('')).toEqual({ ok: false, line: 1 })
  })
})

describe('an untitled tree', () => {
  it('can be read back from its own Markdown', () => {
    const list: MarkdownList = { heading: '', header: [], entries: [{ title: 'Pack', depth: 0, fields: [] }] }
    const read = readMarkdownList(writeMarkdownList(list), KEYS)
    expect(read).toMatchObject({ ok: true, heading: '', entries: [{ title: 'Pack' }] })
  })
})
