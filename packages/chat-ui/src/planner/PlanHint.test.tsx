import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { PlanHint } from './PlanHint'

afterEach(cleanup)

describe('PlanHint', () => {
  it('is open after a tap, which focuses it, clicks it and reports the pointer leaving', async () => {
    render(<PlanHint text="How this works" />)
    const hint = screen.getByRole('img', { name: 'How this works' })
    hint.focus()
    fireEvent.click(hint)
    fireEvent.mouseLeave(hint)
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe('How this works'))
    hint.blur()
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })
})
