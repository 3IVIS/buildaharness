// The state of a search panel: the typed query, the hits of the last search (none until one ran), whether a search is running, and which hit is expanded.
// Pure; the panel draws the state and runs the search. Generic over the hit type.

export interface SearchPanelState<H> {
  query: string
  /** null until a search ran (or after an empty query cleared it); an empty list means "no results". */
  hits: H[] | null
  searching: boolean
  expandedIndex: number | null
}

export type SearchPanelAction<H> =
  | { type: 'query'; query: string }
  | { type: 'clear' }
  | { type: 'start' }
  | { type: 'done'; hits: H[] }
  | { type: 'failed' }
  | { type: 'toggle'; index: number }

export function initialSearchState<H>(): SearchPanelState<H> {
  return { query: '', hits: null, searching: false, expandedIndex: null }
}

/** The query to search for, or null when it is blank (the panel then clears the results instead). */
export function searchQueryToRun(query: string): string | null {
  const trimmed = query.trim()
  return trimmed ? trimmed : null
}

/** Whether the submit button is usable. */
export function canSubmitSearch(state: { query: string; searching: boolean }): boolean {
  return !state.searching && searchQueryToRun(state.query) !== null
}

export function searchPanelReducer<H>(state: SearchPanelState<H>, action: SearchPanelAction<H>): SearchPanelState<H> {
  switch (action.type) {
    case 'query':
      return { ...state, query: action.query }
    case 'clear':
      return { ...state, hits: null }
    case 'start':
      return { ...state, searching: true, expandedIndex: null }
    case 'done':
      return { ...state, searching: false, hits: action.hits }
    case 'failed':
      return { ...state, searching: false }
    case 'toggle':
      return { ...state, expandedIndex: state.expandedIndex === action.index ? null : action.index }
  }
}
