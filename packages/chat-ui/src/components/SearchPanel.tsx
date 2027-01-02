import { useReducer, useState } from 'react'
import type { TranscriptSearchHit } from '@buildaharness/aielia'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { t } from '../messages/search'
import { formatTimestamp } from '@buildaharness/runtime'
import { highlightSegments, initialSearchState, searchPanelReducer, canSubmitSearch, noResultsText, searchHitView, runSearchFlow } from '@buildaharness/runtime'

interface Props {
  /** Bound to assistant.searchTranscript — cross-session by design, same as the CLI's /search (see assistant.ts's doc comment on searchTranscript). */
  search: (query: string) => Promise<TranscriptSearchHit[]>
  onCancel: () => void
  /** Opens the conversation a result is in; left out, a result only unfolds. */
  onOpen?: (sessionId: string) => void
}

/**
 * Bolds the query tokens the ranking would have matched on (see the runtime view_text `highlightSegments`), as real
 * React nodes for <mark> highlighting.
 */
function highlightMatches(content: string, query: string): React.ReactNode {
  if (!/[a-z0-9]/.test(query.toLowerCase())) return content
  return highlightSegments(content, query).map((seg, i) => (seg.match ? <mark key={i}>{seg.text}</mark> : <span key={i}>{seg.text}</span>))
}

/**
 * Cross-session transcript search — the GUI equivalent of the CLI's /search command
 * (review §11 P1: `searchTranscript` already existed and was well-tested, but had no GUI
 * surface at all in chat-ui or desktop). Modeled on SettingsScreen's full-screen-swap
 * header/body layout, since (like Diagnostics) this queries the whole memory store rather
 * than one message — not the per-bubble toggle pattern ChatMessageBubble's "Sources" uses.
 *
 * "Jump to the matched message" (review's task wording) is implemented as expand-in-place to
 * the full untruncated content, not a jump to a different session's live chat view — this app
 * has no multi-session picker anywhere (sessionIdRef is fixed for the lifetime of the mounted
 * App), so there is no "that session's view" to navigate to yet. Expanding a hit is the
 * closest read-only-navigation equivalent that fits today's single-session architecture.
 */
export function SearchPanel({ search, onCancel, onOpen }: Props): React.JSX.Element {
  useBackCloses(true, onCancel, BACK_VIEW)
  const [state, dispatch] = useReducer(searchPanelReducer<TranscriptSearchHit>, undefined, initialSearchState<TranscriptSearchHit>)
  const { query, hits, searching, expandedIndex } = state
  const [problem, setProblem] = useState(false)

  async function handleSearch(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    setProblem(false)
    await runSearchFlow(query, search, {
      clear: () => dispatch({ type: 'clear' }),
      start: () => dispatch({ type: 'start' }),
      done: (found) => dispatch({ type: 'done', hits: found }),
      failed: () => { dispatch({ type: 'failed' }); setProblem(true) },
    }).catch((error: unknown) => console.error('[search]', error))
  }

  return (
    <div className="search-panel">
      <div className="search-panel__header">
        <button type="button" className="search-panel__back" onClick={onCancel}>← {t('back')}</button>
        <div className="search-panel__title">{t('title')}</div>
      </div>

      <div className="search-panel__body">
        <form className="search-panel__form" onSubmit={(e) => void handleSearch(e)}>
          <input
            className="search-panel__input"
            aria-label={t('inputLabel')}
            placeholder={t('placeholder')}
            value={query}
            onChange={(e) => dispatch({ type: 'query', query: e.target.value })}
            autoFocus
          />
          <button type="submit" disabled={!canSubmitSearch(state)}>
            {searching ? t('searching') : t('search')}
          </button>
        </form>

        {problem && <div className="search-panel__empty" role="alert">{t('failed')}</div>}
        {!problem && hits !== null && hits.length === 0 && (
          <div className="search-panel__empty">{noResultsText(query)}</div>
        )}

        {hits !== null && hits.length > 0 && (
          <ul className="search-panel__results">
            {hits.map((hit, i) => {
              const { content, when, roleText, label, snippet } = searchHitView(hit, formatTimestamp)
              return (
              <li key={i} className="search-panel__result">
                <button
                  type="button"
                  className="search-panel__result-row"
                  title={t('session', { id: hit.sessionId })}
                  onClick={() => dispatch({ type: 'toggle', index: i })}
                  aria-expanded={expandedIndex === i}
                  // Explicit, plain-text accessible name — the <mark> highlighting inside is
                  // decorative-only. Letting the browser compute the name from that markup
                  // instead would drop whitespace at every text/element boundary (a real
                  // screen-reader-facing bug, not just a test-matching quirk): per the accname
                  // spec's name-from-content algorithm, each child's own contribution is trimmed
                  // before concatenation, so "about " immediately followed by <mark>garden</mark>
                  // collapses to "aboutgarden" with no space at all.
                  aria-label={label}
                >
                  <span className="search-panel__result-meta" aria-hidden="true">
                    <span className="search-panel__result-role" data-role={hit.role}>{roleText}</span>{' '}
                    <span className="search-panel__result-at">{when}</span>
                  </span>{' '}
                  <span className="search-panel__result-snippet" aria-hidden="true">
                    {highlightMatches(snippet, query)}
                  </span>
                </button>
                {expandedIndex === i && (
                  <div className="search-panel__result-detail">
                    {highlightMatches(content, query)}
                    {onOpen && <div><button type="button" className="write__link" onClick={() => onOpen(hit.sessionId)}>{t('openChat')}</button></div>}
                  </div>
                )}
              </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
