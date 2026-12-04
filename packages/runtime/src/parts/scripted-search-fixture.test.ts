import { describe, expect, it } from 'vitest'
import { fixtureModelScript, fixtureRequestMessage, fixtureSearch, type SearchFixtureItem } from './scripted-search-fixture'

const items: SearchFixtureItem[] = [
  { item: 'A', searchYields: [], finalAnswer: 'a done' },
  { item: 'B', searchYields: ['productive', 'dead_end'], finalAnswer: 'b done' },
  { item: 'C', searchYields: ['dead_end', 'dead_end', 'dead_end'] },
]

describe('search fixtures', () => {
  it('lists the items one per line', () => expect(fixtureRequestMessage(items)).toBe('A\nB\nC'))
  it('scripts searches then the answer, and none for a tripped dead-end window', () => {
    const s = fixtureModelScript(items)
    expect(s.map((r) => r.content || (r.toolCalls![0]!.input as { query: string }).query)).toEqual(['a done', 'B', 'B', 'b done', 'C', 'C', 'C'])
    expect(s[1]!.toolCalls![0]!.id).toBe('fixture-0')
  })
  it('needs a final answer when the window does not trip', () => {
    expect(() => fixtureModelScript([{ item: 'X', searchYields: ['productive'] }])).toThrow('needs a finalAnswer')
  })
  it('plays the yields back in order', async () => {
    const search = fixtureSearch(items)
    expect((await search()).length).toBe(1)
    expect(await search()).toEqual([])
  })
})
