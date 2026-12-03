import { expandSelection as expand, unitOfSelection as unitOf, type SelectionRange, type SelectionUnit } from '@buildaharness/runtime'
import { parseSections } from './article-sections.js'

/** Growing a selection by units of writing: the logic is the shared `text_selection` part; Write supplies its own section parser. */

export type { SelectionUnit, SelectionRange }

/** The next larger unit around the selection, or undefined when the whole article is already selected. With `wholeArticle: false` the whole article is never offered. */
export function expandSelection(text: string, range: SelectionRange, options: { wholeArticle?: boolean } = {}): { range: SelectionRange; unit: SelectionUnit } | undefined {
  return expand(text, range, { ...options, headingsOf: parseSections })
}

/** The unit the selection is: a selection that is exactly a sentence, paragraph or section is that unit; a cursor or a phrase is the sentence around it; anything longer, the smallest unit that holds it. */
export function unitOfSelection(text: string, range: SelectionRange): { range: SelectionRange; unit: SelectionUnit } | undefined {
  return unitOf(text, range, { headingsOf: parseSections })
}
