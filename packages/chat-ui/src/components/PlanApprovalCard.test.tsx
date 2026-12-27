// The card is where a plan is approved: what is sent back must be exactly what the person ticked and typed.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlanApprovalCard } from './PlanApprovalCard'

afterEach(cleanup)

const planApproval = {
  templateName: 'Trip',
  successCriteria: 'Booked',
  rationale: 'Three steps',
  reviewNotes: ['Step 2 spends money'],
  tasks: [
    { id: 't1', description: 'Find trains', riskLevel: 'LOW' },
    { id: 't2', description: 'Book the train', riskLevel: 'HIGH' },
    { id: 't3', description: 'Write it down' },
  ],
} as unknown as Parameters<typeof PlanApprovalCard>[0]['planApproval']

const show = (props: Partial<Parameters<typeof PlanApprovalCard>[0]> = {}) => {
  const on = { onApprove: vi.fn(), onApproveTrusted: vi.fn(), onApproveWithEdits: vi.fn(), onDecline: vi.fn() }
  render(<PlanApprovalCard planApproval={planApproval} {...on} {...props} />)
  return on
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('PlanApprovalCard', () => {
  it('shows the steps with their risk and the review notes, and each choice answers only its own way', () => {
    const on = show()
    expect(screen.getByText('Step 2 spends money')).toBeTruthy()
    expect(screen.getByText('HIGH')).toBeTruthy()
    click('Approve')
    expect(on.onApprove).toHaveBeenCalledTimes(1)
    expect(on.onApproveTrusted).not.toHaveBeenCalled()
    click(/stop asking/)
    expect(on.onApproveTrusted).toHaveBeenCalledTimes(1)
    click('Decline')
    expect(on.onDecline).toHaveBeenCalledTimes(1)
    expect(on.onApproveWithEdits).not.toHaveBeenCalled()
  })

  it('sends the dropped steps and the reworded ones; a dropped or emptied step is not also reworded', () => {
    const on = show()
    click('Approve with edits')
    const boxes = () => screen.getAllByRole('textbox') as HTMLInputElement[]
    fireEvent.change(boxes()[0]!, { target: { value: '  Find night trains  ' } })
    fireEvent.change(boxes()[1]!, { target: { value: 'Book two seats' } })
    fireEvent.change(boxes()[2]!, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Drop task t2' }))
    expect(boxes()).toHaveLength(2)
    click('Confirm edits & approve')
    expect(on.onApproveWithEdits).toHaveBeenCalledWith({ cancelTaskIds: ['t2'], editedTasks: [{ id: 't1', description: 'Find night trains' }] })
    expect(on.onApprove).not.toHaveBeenCalled()
  })

  it('takes a step back from the dropped ones, and Cancel edits forgets everything', () => {
    const on = show()
    click('Approve with edits')
    const drop = () => screen.getByRole('checkbox', { name: 'Drop task t1' })
    fireEvent.click(drop())
    fireEvent.click(drop())
    click('Confirm edits & approve')
    expect(on.onApproveWithEdits).toHaveBeenLastCalledWith({ cancelTaskIds: undefined, editedTasks: [] })
    fireEvent.click(drop())
    click('Cancel edits')
    click('Approve with edits')
    expect((drop() as HTMLInputElement).checked).toBe(false)
  })

  it.each([
    ['declined', 'Declined.'],
    ['approved', 'Approved.'],
    ['approved_with_edits', 'Approved with edits.'],
    ['approved_trusted', 'Approved — file changes, commands and emails during this plan will not be asked about.'],
  ] as const)('once answered (%s) says so and offers nothing', (resolution, text) => {
    show({ resolution })
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
