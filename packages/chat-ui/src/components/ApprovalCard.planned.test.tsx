import { afterEach, describe, expect, it } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { readPlannedActions } from '@buildaharness/aielia'
import { ApprovalCard } from './ApprovalCard'

afterEach(cleanup)

const card = (plannedActions?: { kind: 'reminder' | 'other'; text: string }[]) =>
  render(<ApprovalCard pendingMessage="set both" reason="Creates two reminders." riskLevel="MEDIUM" plannedActions={plannedActions} onApprove={() => {}} onDeny={() => {}} />)

describe('the list on the approval card', () => {
  it('shows each intended action, labelled as intended', () => {
    card([{ kind: 'reminder', text: 'Water the ferns on Monday at 9:00' }, { kind: 'reminder', text: 'Ring the print shop on Friday at 10:00' }])
    expect(screen.getByText('What Aielia intends to do:')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Water the ferns on Monday at 9:00', 'Ring the print shop on Friday at 10:00'])
    expect(screen.getByText(/nothing has run yet/)).toBeInTheDocument()
  })

  it('says so when there is no list, and still asks', () => {
    card([])
    expect(screen.getByText(/could not list the actions/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
  })

  it('adds nothing to a staged action, whose reason is the exact call', () => {
    card(undefined)
    expect(screen.queryByText(/intends to do|could not list/)).toBeNull()
  })

  it('says the list was cut and how many reminders will not be set', () => {
    card(readPlannedActions(Array.from({ length: 23 }, (_, i) => ({ kind: 'reminder', text: `thing ${i}` }))))
    expect(screen.getByText(/This list is cut: 3 more actions are not shown\. 3 reminders among them will not be set\./)).toBeInTheDocument()
  })
})
