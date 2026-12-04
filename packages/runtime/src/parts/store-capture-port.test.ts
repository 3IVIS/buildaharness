import { describe, expect, it } from 'vitest'
import { createStoreCapturePort } from './store-capture-port'
import { createMemoryTextStore } from './text-store'

interface B { text: string; notes: string[] }
type S = { notes: string[] }
const make = (written: string[]) => {
  const store = createMemoryTextStore<B, { id: string; title: string }>((id) => ({ id, title: `T${id}` }))
  const port = createStoreCapturePort<B, { id: string; title: string }, S, string, string[]>(store, {
    keys: { active: 'act', pending: 'pen' }, empty: () => ({ notes: [] }),
    absorb: (state, b) => void state.notes.push(...b.notes),
    recordsOf: (state, id) => state.notes.filter((n) => n.startsWith(`${id}:`)),
    write: async (id, next, base) => void written.push(`${id}:${next.join(',')}|${base?.join(',')}`),
    texts: { text: (b) => b.text, openItems: () => 'open', sources: () => 'src', style: () => 'style', ideas: () => ['i'] },
  })
  return { store, port }
}

describe('store capture port', () => {
  it('gathers every record, and reads what the model is shown (nothing for a missing record)', async () => {
    const { store, port } = make([])
    await store.save('a', { text: 'TEXT', notes: ['a:1'] })
    await store.save('b', { text: 'B', notes: ['b:2'] })
    expect((await port.load()).notes).toEqual(['a:1', 'b:2'])
    expect(await port.articleText?.('a')).toBe('TEXT')
    expect(await port.articleText?.('zz')).toBeUndefined()
    expect(await port.openItemsText?.('a')).toBe('open')
    expect(await port.openItemsText?.('zz')).toBe('')
    expect(await port.ideasText?.('zz')).toEqual([])
    expect(await port.articles()).toEqual([{ id: 'a', title: 'Ta' }, { id: 'b', title: 'Tb' }])
  })
  it('writes only the texts the message changed, with what was read as the base', async () => {
    const written: string[] = []
    const { store, port } = make(written)
    await store.save('a', { text: '', notes: [] })
    await store.save('b', { text: '', notes: [] })
    await port.save({ notes: ['a:1', 'b:2'] }, { notes: ['b:2'] })
    expect(written).toEqual(['a:a:1|'])
    await port.save({ notes: ['b:2'] })
    expect(written).toHaveLength(3)
  })
  it('keeps the active text and the held changes in the settings, an empty list removed', async () => {
    const { store, port } = make([])
    await port.setActive('a'); expect(await port.getActive()).toBe('a'); expect(await store.getSetting('act')).toBe('a')
    await port.setPending(['x']); expect(await port.getPending()).toEqual(['x'])
    await port.setPending([]); expect(await port.getPending()).toBeUndefined()
  })
})
