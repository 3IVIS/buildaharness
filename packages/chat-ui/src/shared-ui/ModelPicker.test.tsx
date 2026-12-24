import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ModelPicker } from './ModelPicker'

describe('ModelPicker', () => {
  it('closes its list on Escape, with the keyboard still in the box', async () => {
    const user = userEvent.setup()
    render(<ModelPicker label="Model" value="a" suggestions={['a', 'b']} onChange={() => undefined} />)
    await user.click(screen.getByRole('textbox', { name: 'Model' }))
    await user.click(screen.getByRole('button', { name: 'Model: choose from the list' }))
    expect(screen.queryByRole('listbox')).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Model' }))
  })
})
