import { autosaveStep } from './article-autosave.js'
import { addCommentOnText, commentsInRange, refreshComments } from './article-comments.js'
import { expandSelection, unitOfSelection, type SelectionRange } from './article-selection.js'
import { parseSections } from './article-sections.js'
import type { ArticleMeta } from './article-model.js'

/** Inputs for the wave-7 pins: the outputs recorded from the code before it moved are in write-wave7-pins.expected.json. */
export const TEXT = '# Post\n\nIntro sentence one. Intro two!\n\n## Latency\n\nThe p99 was 18 ms. It rose later.\n\nSecond paragraph here.\n\n```\n# not a heading\n```\n\n### Deep\n\nDeep text.\n\n## Tail\n\nEnd.\n'
const at = (s: string): number => TEXT.indexOf(s)
export const RANGES: SelectionRange[] = [
  { start: 0, end: 0 }, { start: at('p99'), end: at('p99') }, { start: at('p99'), end: at('p99') + 3 }, { start: at('It rose'), end: at('It rose') + 7 },
  { start: at('Second'), end: at('Second') }, { start: at('not a'), end: at('not a') + 3 }, { start: at('Deep text'), end: at('Deep text') + 4 },
  { start: at('End'), end: TEXT.length }, { start: TEXT.length + 5, end: 2 }, { start: at('Intro'), end: at('Intro two') },
]
const chain = (range: SelectionRange, wholeArticle: boolean): unknown[] => {
  const out: unknown[] = []
  let cur: SelectionRange | undefined = range
  for (let i = 0; i < 8 && cur; i++) {
    const n = expandSelection(TEXT, cur, { wholeArticle })
    if (!n) break
    out.push(n)
    cur = n.range
  }
  return out
}
export const AUTOSAVE_EDITS: [string, string, number | null][] = [
  ['Hello', 'Hello', null], ['Hello wor', 'Hello worl', null], ['Hello world', 'Hello world.', 3], ['One. Two', 'One. Two three', 0],
  ['One. Two three', 'One. Twox three', 5], ['One. Two', 'One! Two', 4], ['a\n\nb', 'a\n\nbc', 0], ['a\n', 'a\n# H', 0], ['a\n# H', 'a\n# H\n', 0], ['', 'x', null], ['Abc def', 'Abc dXef', 99],
]
const meta = (): ArticleMeta => ({ id: 'a-1', comments: [] }) as unknown as ArticleMeta
export function record(): unknown {
  const md = 'Alpha beta. The p99 was 18 ms.\n\nOther text.'
  const r1 = addCommentOnText(meta(), md, { start: 14, end: 14 }, '  check ', 'T1')
  const m1 = (r1.ok ? r1.meta : meta())
  const r2 = addCommentOnText(m1, md, { start: 0, end: 5 }, 'second', 'T2')
  const m2 = r2.ok ? r2.meta : m1
  const moved = refreshComments(m2, 'New lead. ' + md)
  const gone = refreshComments(m2, 'Nothing remains')
  const back = refreshComments(gone, md)
  return {
    sections: parseSections(TEXT),
    expand: RANGES.map((r) => [chain(r, true), chain(r, false)]),
    unit: RANGES.map((r) => unitOfSelection(TEXT, r) ?? null),
    autosave: AUTOSAVE_EDITS.map(([a, b, l]) => autosaveStep(a, b, l)),
    comments: {
      empty: addCommentOnText(meta(), md, { start: 0, end: 1 }, '   ', 'T'), blank: addCommentOnText(meta(), '', { start: 0, end: 0 }, 'x', 'T'), r1, r2,
      inRange: [commentsInRange(m2, { start: 0, end: 3 }), commentsInRange(m2, { start: 40, end: 41 }), commentsInRange(gone, { start: 0, end: 90 })],
      moved, gone, back, same: refreshComments(m2, md) === m2, noSpans: refreshComments(meta(), md).comments,
    },
  }
}
