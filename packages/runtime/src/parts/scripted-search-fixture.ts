// Scripted-client fixtures for a batch of list items: each item says how many searches its sub-loop makes (each productive or a dead end) and what the
// model finally answers. Generic over the item; the data (the items) is the app's.
import type { LLMStructuredResponse } from '../llm-client'
import type { WebSearchResult } from '../web'

export interface SearchFixtureItem {
  /** Exact list-item text, as it appears (one per line) in the request message. */
  item: string
  searchYields: ReadonlyArray<'productive' | 'dead_end'>
  /** The model's final per-item answer; omitted only for an item whose last yields trip the dead-end window. */
  finalAnswer?: string
}

/** How many dead ends in a row end an item without a final call (the batch loop's window). */
export const DEAD_END_WINDOW = 3

/** The request message: each item on its own line. */
export function fixtureRequestMessage(items: readonly SearchFixtureItem[]): string {
  return items.map((i) => i.item).join('\n')
}

const tripsDeadEndWindow = (item: SearchFixtureItem): boolean => item.searchYields.length >= DEAD_END_WINDOW && item.searchYields.slice(-DEAD_END_WINDOW).every((y) => y === 'dead_end')

/** The ordered model script every item's sub-loop consumes: one search call per yield, then the final answer unless the dead-end window trips. */
export function fixtureModelScript(items: readonly SearchFixtureItem[]): LLMStructuredResponse[] {
  let callId = 0
  const responses: LLMStructuredResponse[] = []
  for (const fixtureItem of items) {
    for (const _yield of fixtureItem.searchYields) {
      responses.push({ content: '', toolCalls: [{ id: `fixture-${callId++}`, name: 'web_search', input: { query: fixtureItem.item } }] })
    }
    if (!tripsDeadEndWindow(fixtureItem)) {
      if (fixtureItem.finalAnswer === undefined) throw new Error(`Fixture item "${fixtureItem.item}" needs a finalAnswer — its search yields don't trip the dead-end window`)
      responses.push({ content: fixtureItem.finalAnswer })
    }
  }
  return responses
}

/** A stateful search mock consuming the yields in the order the script schedules its calls: an empty result for a dead end, one real-looking result otherwise. */
export function fixtureSearch(items: readonly SearchFixtureItem[]): () => Promise<WebSearchResult[]> {
  const yields = items.flatMap((i) => i.searchYields)
  let i = 0
  return async () => {
    if (yields[i++] === 'dead_end') return []
    return [{ title: 'School website', url: 'https://example.com', snippet: 'The open house date is confirmed on the school calendar.' }]
  }
}
