import { describe, expect, it } from 'vitest'
import { addIdeaToList, editIdeaIn, nextIdeaId, setIdeaStateIn, type IdeaLike } from './idea-list'

interface Idea extends IdeaLike { origin: string; createdAt: string; model?: string }
const words = { noText: 'no text', noSection: (id: string) => `no section ${id}`, duplicate: 'dup', noIdea: (id: string) => `no idea ${id}` }
const rule = { sectionExists: (id: string) => id === 's1', openState: 'open', droppedState: 'dropped', now: 'T', words, make: (b: IdeaLike & { origin: string; createdAt: string }) => b as Idea }

describe('idea list', () => {
  it('numbers past ids taken', () => {
    expect(nextIdeaId([])).toBe('id1')
    expect(nextIdeaId([{ id: 'id2' }])).toBe('id3')
  })
  it('adds, trims, and refuses empty, unknown section and duplicate (a dropped one may come back)', () => {
    const r = addIdeaToList([], { text: ' a point ', origin: 'writer', sectionId: 's1' }, rule)
    expect(r).toEqual({ ok: true, idea: { id: 'id1', text: 'a point', origin: 'writer', sectionId: 's1', state: 'open', createdAt: 'T' }, ideas: expect.any(Array) })
    expect(addIdeaToList([], { text: ' ', origin: 'writer' }, rule)).toEqual({ ok: false, reason: 'no text' })
    expect(addIdeaToList([], { text: 'x', origin: 'writer', sectionId: 's9' }, rule)).toEqual({ ok: false, reason: 'no section s9' })
    const list = [{ id: 'id1', text: 'a', state: 'open', origin: 'w', createdAt: 'T' }]
    expect(addIdeaToList(list, { text: 'a', origin: 'w' }, rule)).toEqual({ ok: false, reason: 'dup' })
    expect(addIdeaToList([{ ...list[0], state: 'dropped' }], { text: 'a', origin: 'w', model: 'm' }, rule).ok).toBe(true)
  })
  it('puts an idea back to open and forgets where it was used', () => {
    const list: Idea[] = [{ id: 'id1', text: 'a', state: 'used', usedIn: 'x', origin: 'w', createdAt: 'T' }]
    const r = setIdeaStateIn(list, 'id1', 'open', rule)
    expect(r.ok && 'usedIn' in r.idea && r.idea.usedIn).toBeUndefined()
    const used = setIdeaStateIn(list, 'id1', 'dropped', rule)
    expect(used.ok && used.idea.usedIn).toBe('x')
    expect(setIdeaStateIn(list, 'nope', 'open', rule)).toEqual({ ok: false, reason: 'no idea nope' })
  })
  it('edits the text and the section, and clears it with null', () => {
    const list: Idea[] = [{ id: 'id1', text: 'a', state: 'open', sectionId: 's1', origin: 'w', createdAt: 'T' }]
    expect(editIdeaIn(list, 'id1', { text: ' b ' }, rule)).toMatchObject({ ok: true, idea: { text: 'b', sectionId: 's1' } })
    expect(editIdeaIn(list, 'id1', { sectionId: null }, rule)).toMatchObject({ ok: true, idea: { sectionId: undefined } })
    expect(editIdeaIn(list, 'id1', { text: ' ' }, rule)).toEqual({ ok: false, reason: 'no text' })
    expect(editIdeaIn(list, 'id1', { sectionId: 's9' }, rule)).toEqual({ ok: false, reason: 'no section s9' })
    expect(editIdeaIn(list, 'zz', {}, rule)).toEqual({ ok: false, reason: 'no idea zz' })
  })
})
