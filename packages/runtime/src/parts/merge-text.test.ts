import { describe, it, expect } from 'vitest'
import { mergeText } from './merge-text'

const base = 'One two three.\n\nFour five six.\n'

describe('mergeText', () => {
  it('keeps changes made in different places', () => {
    expect(mergeText(base, base.replace('One', 'My one'), base.replace('six', 'seven'))).toEqual({ text: 'My one two three.\n\nFour five seven.\n', conflict: false })
  })
  it('keeps changes to different words of the same line', () => {
    expect(mergeText(base, base.replace('three.', 'three. Typed.'), base.replace('One', 'First'))).toEqual({ text: 'First two three. Typed.\n\nFour five six.\n', conflict: false })
  })
  it('keeps mine where both changed the same words, and says so', () => {
    expect(mergeText(base, base.replace('two', 'mine'), base.replace('two', 'theirs'))).toEqual({ text: base.replace('two', 'mine'), conflict: true })
  })
  it('keeps both when both add at the same place', () => {
    const r = mergeText('A.\n', 'A.\nMine.\n', 'A.\nTheirs.\n')
    expect(r.conflict).toBe(false)
    expect(r.text).toContain('Mine.')
    expect(r.text).toContain('Theirs.')
  })
  it('takes whichever side changed when the other did not', () => {
    expect(mergeText(base, base, 'x').text).toBe('x')
    expect(mergeText(base, 'y', base).text).toBe('y')
  })
  it('never loses a word typed far from the other changes in a long text', () => {
    const long = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} has a few words in it.`).join('\n\n')
    const r = mergeText(long, long.replace('Paragraph 399 has', 'Paragraph 399 typed has'), long.replace('Paragraph 3 has', 'Paragraph 3 resolved has'))
    expect(r.conflict).toBe(false)
    expect(r.text).toContain('399 typed has')
    expect(r.text).toContain('3 resolved has')
  })
})

describe('a change that is the other one typed further', () => {
  it('is taken once, not twice', () => {
    expect(mergeText('Body.', 'Body. Hello world', 'Body. Hello')).toEqual({ text: 'Body. Hello world', conflict: false })
    expect(mergeText('Body.', 'Body. Hello', 'Body. Hel')).toEqual({ text: 'Body. Hello', conflict: false })
    expect(mergeText('One.\n', 'One.\nTwo more', 'One.\nTwo')).toEqual({ text: 'One.\nTwo more', conflict: false })
  })
  it('does not hide that the stored text lost words', () => {
    expect(mergeText('foo bar', 'foo bar baz', 'foo').text).not.toBe('foo bar baz')
  })
})
