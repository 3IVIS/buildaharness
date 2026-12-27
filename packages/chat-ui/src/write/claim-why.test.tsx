import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ArticleMeta } from '@buildaharness/aielia'
import { IssuesPanel } from './IssuesPanel'
import { TextNotes } from './TextNotes'
import recording from './sample-recording.json'

const bundle = recording.bundle as unknown as { meta: ArticleMeta; markdown: string }
const claim = bundle.meta.claims.find((c) => c.check !== undefined && c.sourceStatus !== 'supported')!
const reason = claim.check!.reason
const none = (): void => undefined

describe('a claim that was checked says why', () => {
  it('in the Issues list', async () => {
    const p = { meta: bundle.meta, busy: false, model: 'm', notes: [], onResolve: none, onResolveAll: none, onClearNotes: none, onAccept: none, onReject: none, onEditSuggestion: none, onCommentState: none, onEditComment: none, onClearSection: none, onConfirmLink: none, onRemoveLink: none, onEditCorrection: none, onJump: none }
    render(<IssuesPanel {...p} />)
    await userEvent.click(screen.getByRole('button', { name: /Claims without support/ }))
    expect(screen.getByText(`Why: ${reason}`)).toBeInTheDocument()
  })

  it('in the box under the text, beside the matching passage and not the top of the page', async () => {
    const props = { issues: null, issuesCount: 0, links: null, history: null, meta: bundle.meta, markdown: bundle.markdown, selection: { start: claim.position, end: claim.position }, busy: false, model: 'm', onHide: none, onHeight: none, onAdd: none, onFiles: none, onSaveComments: none, onDetach: none, onConfirm: none, onRead: none, onAcceptNew: none, onLines: none, onUseFolderFile: none, onCloseFolder: none, onCheck: none, onVerify: none, canSearch: true, candidates: {}, onFindSources: none, onUseCandidate: none, onDismissCandidates: none }
    const { container } = render(<TextNotes {...props} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Sources' }))
    expect(screen.getByText(`Why: ${reason}`)).toBeInTheDocument()
    expect(container.textContent).not.toContain('Pricing Teams About Blog Log In Start writing Sign up')
    expect(screen.getByRole('button', { name: 'Read the page again' })).toBeInTheDocument()
  })
})
