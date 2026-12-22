import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AskForChange } from './AskForChange'
import { BuildSurface } from './BuildSurface'
import { studioKey } from './session-key'
import { toyDesign } from './run-fixture'

afterEach(() => { cleanup(); studioKey.clear() })

describe('one key for the whole session', () => {
  it('is entered on one screen and held on the others, and forgetting it forgets it everywhere', () => {
    render(<><BuildSurface /><AskForChange design={toyDesign()} onApply={() => {}} /></>)
    expect(screen.getAllByLabelText('Key').length).toBe(2)
    fireEvent.change(screen.getAllByLabelText('Key')[0]!, { target: { value: 'sk-ant-secret-shared-0123456789' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Use for this tab' })[0]!)
    // the other screen shows it as held, with no second box
    expect(screen.queryAllByLabelText('Key').length).toBe(0)
    expect(screen.getAllByText('A key is held for this tab.').length).toBe(2)
    expect(document.body.innerHTML).not.toContain('sk-ant-secret-shared-0123456789')
    fireEvent.click(screen.getAllByRole('button', { name: 'Forget the key' })[1]!)
    expect(screen.getAllByLabelText('Key').length).toBe(2)
    expect(studioKey.present).toBe(false)
  })

  it('is kept in memory only, never written to storage', () => {
    act(() => studioKey.set('sk-secret-shared-2'))
    expect(JSON.stringify({ ...localStorage })).not.toContain('sk-secret-shared-2')
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('sk-secret-shared-2')
    expect(JSON.stringify(studioKey)).not.toContain('sk-secret-shared-2')
  })
})
