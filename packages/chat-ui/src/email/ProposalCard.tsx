import { t } from '../messages/email'
import { Fragment } from 'react'
import type { MailProposal, ProposedMessage } from '@buildaharness/runtime/mail'
import { BatchPreview } from '../shared-ui/BatchPreview'

export type ProposalState = { status: 'applying' | 'cancelled' } | { status: 'nothing'; why?: string } | { status: 'done'; actionId: string; count: number; threads: string[]; why?: string }

const count = (n: number): string => `${n} message${n === 1 ? '' : 's'}`

/** An address may wrap after its @ and its dots, so it is not cut in the middle of a word. */
const breakable = (address: string): React.ReactNode => address.split(/(?<=[@.])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)

/**
 * A change the chat proposes, under its answer: every message it would touch, then Apply or Cancel (one message like twelve),
 * and once applied, Undo. Nothing has changed before Apply is pressed.
 */
export function ProposalCard({ proposal, state, undone, onApply, onCancel, onUndo }: {
  proposal: MailProposal
  state: ProposalState | undefined
  undone: boolean
  onApply: () => void
  onCancel: () => void
  onUndo: () => void
}): React.JSX.Element {
  if (state?.status === 'cancelled') return <p className="achat__proposed" role="status">{t('notAppliedNothingChanged')}</p>
  if (state?.status === 'nothing') return <p className="achat__proposed" role="status">{t('nothingWasChanged')}{state.why ? ` ${state.why}` : ''}</p>
  if (state?.status === 'done') {
    return (
      <p className="achat__proposed" role="status">
        {undone ? t('undoneOf', { label: proposal.label.toLowerCase(), count: count(state.count) }) : <>{t('done', { label: proposal.label.toLowerCase() })}{' '}{count(state.count)}. <button type="button" className="achat__undo" onClick={onUndo}>{t('undo')}</button></>}
        {state.why && !undone ? ` ${state.why}` : ''}
      </p>
    )
  }
  return (
    <div className="achat__proposed">
      <p className="achat__proposedhead">{proposal.label}: {count(proposal.messages.length)}</p>
      <BatchPreview<ProposedMessage>
        preview={{ status: 'ready', revision: '', changes: { rows: proposal.messages.map((m) => ({ id: m.id, before: m, after: m })), unchanged: [], missing: [], overCeiling: false, needsConfirmation: true } }}
        describe={(row) => <><span>{row.after!.subject || '(no subject)'}</span><div className="write__reason achat__from">{breakable(row.after!.from)}</div></>}
        busy={state?.status === 'applying'} onApply={onApply} onCancel={onCancel}
      />
    </div>
  )
}
