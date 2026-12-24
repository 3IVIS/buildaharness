import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArticleMeta } from '@buildaharness/aielia'
import { IssuesPanel } from './IssuesPanel'
import { StatusCounts } from './StatusCounts'

afterEach(cleanup)

const r = { unsourcedFactualClaims: 9, staleOrUnsupportedClaims: 0, openComments: 1, sectionsNeedingReview: 0 }

describe('the status line counts', () => {
  it('lists only what is left, and each count asks for its issue group', () => {
    const open = vi.fn()
    render(<StatusCounts readiness={r} hasClaims hasText onOpen={open} />)
    expect(screen.queryByText(/stale/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '1 open comment: show in Issues' }))
    expect(open).toHaveBeenCalledWith(['comments'])
    fireEvent.click(screen.getByRole('button', { name: '9 unsourced: show in Issues' }))
    expect(open).toHaveBeenLastCalledWith(['unsupported'])
  })

  it('says Ready when nothing is left, and not when claims were never looked for', () => {
    const none = { unsourcedFactualClaims: 0, staleOrUnsupportedClaims: 0, openComments: 0, sectionsNeedingReview: 0 }
    const { rerender } = render(<StatusCounts readiness={none} hasClaims hasText onOpen={() => undefined} />)
    expect(screen.getByText('Ready')).toBeTruthy()
    rerender(<StatusCounts readiness={none} hasClaims={false} hasText onOpen={() => undefined} />)
    expect(screen.queryByText('Ready')).toBeNull()
    expect(screen.getByText('claims not found yet')).toBeTruthy()
  })

  it('opens the asked group in the Issues list', () => {
    const meta = { ...createArticleMeta('a', 'T'), comments: [{ id: 'wc1@a', articleId: 'a', text: 'Too long', state: 'open' as const, conflictsWith: [], origin: 'writer', capturedAt: '2026-01-01' }] }
    const props = { meta: meta as never, busy: false, model: 'm', notes: [], onResolve: () => undefined, onResolveAll: () => undefined, onClearNotes: () => undefined, onAccept: () => undefined, onReject: () => undefined, onEditSuggestion: () => undefined, onCommentState: () => undefined, onEditComment: () => undefined, onClearSection: () => undefined, onConfirmLink: () => undefined, onRemoveLink: () => undefined, onEditCorrection: () => undefined, onJump: () => undefined }
    const { rerender } = render(<IssuesPanel {...props} />)
    expect(screen.queryByText('Too long')).toBeNull()
    rerender(<IssuesPanel {...props} focus={{ categories: ['comments'], n: 1 }} />)
    expect(screen.getByText('Too long')).toBeTruthy()
  })
})

it('says an article that was checked and has no factual claims has none, not that they are still to be found (WR-T4)', () => {
  const none = { unsourcedFactualClaims: 0, staleOrUnsupportedClaims: 0, openComments: 0, sectionsNeedingReview: 0 } as Parameters<typeof StatusCounts>[0]['readiness']
  render(<StatusCounts readiness={none} hasClaims={false} hasText checked onOpen={() => undefined} />)
  expect(screen.getByText('no factual claims')).toBeTruthy()
  expect(screen.queryByText('claims not found yet')).toBeNull()
})

it('does not say nothing needs attention about an article that was not checked', () => {
  const nothing = () => undefined
  const props = { meta: createArticleMeta('a', 'T') as never, busy: false, model: 'm', notes: [], onResolve: nothing, onResolveAll: nothing, onClearNotes: nothing, onAccept: nothing, onReject: nothing, onEditSuggestion: nothing, onCommentState: nothing, onEditComment: nothing, onClearSection: nothing, onConfirmLink: nothing, onRemoveLink: nothing, onEditCorrection: nothing, onJump: nothing }
  const { rerender } = render(<IssuesPanel {...props} unchecked="never" />)
  expect(screen.getByText(/^Not checked yet/)).toBeTruthy()
  rerender(<IssuesPanel {...props} unchecked="changed" />)
  expect(screen.getByText('Not checked since the text changed.')).toBeTruthy()
  expect(screen.queryByText(/Nothing needs your attention/)).toBeNull()
  rerender(<IssuesPanel {...props} />)
  expect(screen.getByText('Nothing needs your attention.')).toBeTruthy()
})
