import { describe, it, expect } from 'vitest'
import { initialSearchState, searchPanelReducer, searchQueryToRun, canSubmitSearch } from './search-state'

describe('search panel state', () => {
  it('starts empty with no results shown', () => {
    expect(initialSearchState<string>()).toEqual({ query: '', hits: null, searching: false, expandedIndex: null })
  })
  it('a blank query is not run and cannot be submitted', () => {
    expect(searchQueryToRun('   ')).toBeNull()
    expect(searchQueryToRun(' a b ')).toBe('a b')
    expect(canSubmitSearch({ query: ' ', searching: false })).toBe(false)
    expect(canSubmitSearch({ query: 'x', searching: true })).toBe(false)
    expect(canSubmitSearch({ query: 'x', searching: false })).toBe(true)
  })
  it('runs a search: start collapses, done stores hits, failure keeps old hits', () => {
    let s = searchPanelReducer(initialSearchState<string>(), { type: 'query', query: 'x' })
    s = searchPanelReducer(s, { type: 'done', hits: ['a', 'b'] })
    s = searchPanelReducer(s, { type: 'toggle', index: 1 })
    expect(s.expandedIndex).toBe(1)
    s = searchPanelReducer(s, { type: 'start' })
    expect(s).toMatchObject({ searching: true, expandedIndex: null, hits: ['a', 'b'] })
    s = searchPanelReducer(s, { type: 'failed' })
    expect(s).toMatchObject({ searching: false, hits: ['a', 'b'] })
    s = searchPanelReducer(s, { type: 'clear' })
    expect(s.hits).toBeNull()
  })
  it('toggling the expanded hit again collapses it', () => {
    let s = searchPanelReducer(initialSearchState<string>(), { type: 'toggle', index: 2 })
    expect(s.expandedIndex).toBe(2)
    s = searchPanelReducer(s, { type: 'toggle', index: 2 })
    expect(s.expandedIndex).toBeNull()
  })
})
