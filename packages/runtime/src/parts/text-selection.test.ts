import { describe, expect, it } from 'vitest'
import { addTextComment, commentsOverlapping, refreshTextComments, type SpannedComment } from './text-comments'
import { autosaveStep, expandSelection, parseHeadings, unitOfSelection } from './text-selection'

const TEXT = '# Post\n\nOne. Two!\n\n## A\n\nThe p99 was 18 ms.\n\n```\n# no\n```\n\n## B\n\nEnd.\n'

describe('text selection units', () => {
  it('headings skip fenced code and keep a lead section', () => {
    expect(parseHeadings('lead\n# H\n```\n# x\n```').map((h) => [h.heading, h.level])).toEqual([['', 0], ['H', 1]])
  })
  it('grows sentence, paragraph, section, article', () => {
    let r = { start: TEXT.indexOf('p99'), end: TEXT.indexOf('p99') }
    const units: string[] = []
    for (let n = expandSelection(TEXT, r); n; n = expandSelection(TEXT, r)) { units.push(n.unit); r = n.range }
    expect(units[0]).toBe('sentence')
    expect(units.at(-1)).toBe('section') // the top heading holds the whole article
    expect(expandSelection(TEXT, r)).toBeUndefined()
  })
  it('takes the heading parser from the app', () => {
    const none = expandSelection('a. b.\n\nc.', { start: 0, end: 0 }, { headingsOf: () => [] })
    expect(none?.unit).toBe('sentence')
    expect(unitOfSelection(TEXT, { start: 0, end: 0 }, { headingsOf: () => [] })?.unit).toBe('sentence')
  })
  it('autosaves at a finished sentence or heading, and before leaving a sentence', () => {
    expect(autosaveStep('Hi', 'Hi.', null).moment).toBe('after')
    expect(autosaveStep('a\n', 'a\n# H\n', null).moment).toBe('after')
    expect(autosaveStep('One. Two', 'One. Twox', 0).moment).toBe('before')
    expect(autosaveStep('x', 'x', 3)).toEqual({ moment: null, sentenceStart: 3 })
  })
})

describe('text comments', () => {
  type C = SpannedComment & { id: string; text: string }
  const md = 'Alpha. The p99 was 18 ms.'
  it('adds on the unit, refuses empty or no text', () => {
    const make = (text: string, span: C['span']): C => ({ id: 'c1', text, span })
    const r = addTextComment<C>([], md, { start: 10, end: 10 }, ' hi ', make)
    expect(r.ok && r.comment.span?.quote).toBe('The p99 was 18 ms.')
    expect(addTextComment<C>([], md, { start: 0, end: 0 }, '  ', make)).toEqual({ ok: false, reason: 'A comment needs some text.' })
    expect(addTextComment<C>([], '', { start: 0, end: 0 }, 'x', make).ok).toBe(false)
  })
  it('follows the text, marks it outdated when gone, finds it again, never drops', () => {
    const c: C = { id: 'c', text: 'x', span: { start: 7, end: 25, quote: 'The p99 was 18 ms.' } }
    const moved = refreshTextComments([c], 'Intro. ' + md)
    expect(moved[0].span?.start).toBe(14)
    const gone = refreshTextComments([c], 'nothing')
    expect(gone[0]).toMatchObject({ outdated: true, text: 'x' })
    expect(refreshTextComments(gone, md)[0].outdated).toBeUndefined()
    expect(commentsOverlapping(gone, { start: 0, end: 99 })).toEqual([])
    expect(commentsOverlapping([c], { start: 8, end: 9 })).toHaveLength(1)
  })
})
