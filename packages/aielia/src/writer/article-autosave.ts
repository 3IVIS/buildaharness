import { autosaveStep as step, type AutosaveStep } from '@buildaharness/runtime'
import { parseSections } from './article-sections.js'

/**
 * When the page should save a version by itself while the writer types: a sentence has been finished, a section has been started, or the writer
 * has begun changing a different sentence. The logic is the shared `text_selection` part; Write supplies its own section parser.
 */

export type { AutosaveStep }

export function autosaveStep(prev: string, next: string, lastSentenceStart: number | null): AutosaveStep {
  return step(prev, next, lastSentenceStart, { headingsOf: parseSections })
}
