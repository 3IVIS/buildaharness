import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { inOrder, scriptedModel } from '@buildaharness/runtime/testkit'
import { AskForChange } from './AskForChange'
import { toyDesign } from './run-fixture'
import { studioKey } from './session-key'

afterEach(() => { cleanup(); studioKey.clear() })

const changed = () => {
  const d = JSON.parse(JSON.stringify(toyDesign())) as { identity: { name: string } }
  d.identity.name = 'Renamed by the model'
  return d
}
const ask = (text: string) => {
  fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Draft the change' }))
}

describe('Ask for a change', () => {
  it('lists what would differ and applies nothing until asked', async () => {
    const applied: unknown[] = []
    render(<AskForChange design={toyDesign()} onApply={(d) => applied.push(d)} makeClient={() => scriptedModel(inOrder([JSON.stringify(changed())]))} />)
    ask('rename it')
    await waitFor(() => expect(screen.getByLabelText('Proposed change')).toBeTruthy(), { timeout: 5000 })
    expect(screen.getByText(/1 difference from the current design/)).toBeTruthy()
    expect(screen.getByText('identity.name').tagName).toBe('CODE')
    expect(applied).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Apply this change to the design' }))
    expect((applied[0] as { identity: { name: string } }).identity.name).toBe('Renamed by the model')
  })

  it('says so when the draft is the same design, and offers nothing to apply', async () => {
    render(<AskForChange design={toyDesign()} onApply={() => {}} makeClient={() => scriptedModel(inOrder([JSON.stringify(toyDesign())]))} />)
    ask('keep it as it is')
    await waitFor(() => expect(screen.getByText(/nothing would change/)).toBeTruthy(), { timeout: 5000 })
    expect(screen.queryByRole('button', { name: 'Apply this change to the design' })).toBeNull()
  })

  it('changes nothing when the draft never passes the check', async () => {
    const applied: unknown[] = []
    render(<AskForChange design={toyDesign()} onApply={(d) => applied.push(d)} makeClient={() => scriptedModel(() => '{"not":"a design"}')} />)
    ask('anything')
    await waitFor(() => expect(screen.getByText(/did not pass the design check/)).toBeTruthy(), { timeout: 5000 })
    expect(applied).toEqual([])
  })

  it('needs a key before it drafts', () => {
    render(<AskForChange design={toyDesign()} onApply={() => {}} />)
    fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'x' } })
    expect((screen.getByRole('button', { name: 'Draft the change' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
