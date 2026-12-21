import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { inOrder, scriptedModel } from '@buildaharness/runtime/testkit'
import { BuildSurface, exampleDesign } from './BuildSurface'
import { toyDesign } from './run-fixture'
import { DESIGN_HANDOFF_KEY } from './handoff'
import { studioKey } from './session-key'

afterEach(() => { cleanup(); sessionStorage.clear(); studioKey.clear() })

const ask = (text: string) => {
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Draft a design' }))
}

describe('Describe an app', () => {
  it.skipIf(exampleDesign() === undefined)('shows the model a small shipped design as the shape to follow', async () => {
    const model = scriptedModel(inOrder([JSON.stringify(toyDesign())]))
    render(<BuildSurface makeClient={() => model} />)
    ask('sort my documents')
    await waitFor(() => expect(model.calls.length).toBeGreaterThan(0), { timeout: 5000 })
    expect(model.calls[0]!.user).toContain('An example of the format:')
  })

  it('drafts a design, says what it can do and asks first, and opens it in the design view only when asked', async () => {
    render(<BuildSurface makeClient={() => scriptedModel(inOrder([JSON.stringify(toyDesign())]))} />)
    ask('sort my documents')
    await waitFor(() => expect(screen.getByLabelText('Proposed design')).toBeTruthy(), { timeout: 5000 })
    expect(screen.getByText(/passed the design check first time/)).toBeTruthy()
    expect(screen.getByText('It asks you first')).toBeTruthy()
    expect(sessionStorage.getItem(DESIGN_HANDOFF_KEY)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Open in the design view/ }))
    expect(JSON.parse(sessionStorage.getItem(DESIGN_HANDOFF_KEY)!).identity.id).toBe((toyDesign() as { identity: { id: string } }).identity.id)
  })

  it('does not draw a second picture of the app: the draft is said in words, and drawn on the canvas once it is opened', async () => {
    const { container } = render(<BuildSurface makeClient={() => scriptedModel(inOrder([JSON.stringify(toyDesign())]))} />)
    ask('sort my documents')
    await waitFor(() => expect(screen.getByLabelText('Proposed design')).toBeTruthy(), { timeout: 5000 })
    expect(container.querySelector('.map-box')).toBeNull()
    expect(screen.queryByLabelText('The draft as a map')).toBeNull()
    expect(screen.getByText(/Open in the design view/, { selector: 'p' })).toBeTruthy()
  })

  it('lists what the model left out next to the proposal', async () => {
    render(<BuildSurface makeClient={() => scriptedModel(inOrder([JSON.stringify({ design: toyDesign(), leftOut: ['Writing a file for each note'] })]))} />)
    ask('sort my documents')
    await waitFor(() => expect(screen.getByLabelText('Proposed design')).toBeTruthy(), { timeout: 5000 })
    expect(screen.getByText('Left out, because the parts cannot do it')).toBeTruthy()
    expect(screen.getByText('Writing a file for each note')).toBeTruthy()
  })

  it('says what is still wrong when the draft never passes, and keeps nothing', async () => {
    render(<BuildSurface makeClient={() => scriptedModel(() => '{"not":"a design"}')} />)
    ask('anything')
    await waitFor(() => expect(screen.getByLabelText('Not a valid design')).toBeTruthy(), { timeout: 5000 })
    expect(screen.getByText(/Nothing was kept/)).toBeTruthy()
    expect(sessionStorage.getItem(DESIGN_HANDOFF_KEY)).toBeNull()
  })

  it('needs a key before it drafts, and never prints it', async () => {
    render(<BuildSurface />)
    fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'x' } })
    expect((screen.getByRole('button', { name: 'Draft a design' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-ant-secret-abc-0123456789' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Forget the key' })).toBeTruthy())
    expect(document.body.innerHTML).not.toContain('sk-ant-secret-abc-0123456789')
  })

  it('shows what a safety level changes, and does not offer the opt-in level until it is chosen knowingly', async () => {
    render(<BuildSurface makeClient={() => scriptedModel(inOrder([JSON.stringify(toyDesign())]))} />)
    ask('sort my documents')
    await waitFor(() => expect(screen.getByLabelText('Proposed design')).toBeTruthy(), { timeout: 5000 })
    fireEvent.change(screen.getByLabelText('Safety level'), { target: { value: 'ask_risky' } })
    const open = screen.getByRole('button', { name: /Open in the design view/ }) as HTMLButtonElement
    expect(open.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('I understand and choose this'))
    expect(open.disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Safety level'), { target: { value: 'ask_first' } })
    expect((screen.getByRole('button', { name: /Open in the design view/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByText(/Anything that changes something waits for your yes/)).toBeTruthy()
  })
})
