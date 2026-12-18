import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Disclosure } from './controls'

afterEach(cleanup)

describe('Disclosure', () => {
  it('keeps the remove icon out of the summary, so a screen reader can reach both', () => {
    const onRemove = vi.fn()
    const { container } = render(<Disclosure summary="loop a" removeLabel="Remove loop a" onRemove={onRemove}><p>body</p></Disclosure>)
    const button = screen.getByRole('button', { name: 'Remove loop a' })
    expect(button.closest('summary')).toBeNull()
    expect(button.closest('details')).toBeNull()
    expect(container.querySelector('summary')?.textContent).toBe('loop a')
    fireEvent.click(button)
    expect(onRemove).toHaveBeenCalledOnce()
  })
  it('opens when told to and is closed otherwise', () => {
    const { container, rerender } = render(<Disclosure summary="x" removeLabel="r" onRemove={() => {}}>c</Disclosure>)
    expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(false)
    rerender(<Disclosure summary="x" open removeLabel="r" onRemove={() => {}}>c</Disclosure>)
    expect((container.querySelector('details') as HTMLDetailsElement).open).toBe(true)
  })
})
