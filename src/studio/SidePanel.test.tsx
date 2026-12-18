import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SidePanel } from './SidePanel'

afterEach(cleanup)

describe('SidePanel', () => {
  it('is a modal dialog named by its title (not an aside, which cannot be a dialog), with Close in its own row', () => {
    const { container } = render(<SidePanel title="Describe an app"><p>x</p></SidePanel>)
    const dialog = screen.getByRole('dialog', { name: 'Describe an app' })
    expect(dialog.tagName).toBe('DIV')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(container.querySelector('.side-panel__bar a')?.getAttribute('href')).toBe('#start')
  })
  it('Escape goes to the close address, and a hidden panel ignores it', () => {
    window.location.hash = '#build'
    const { rerender } = render(<SidePanel title="t" hidden><p>x</p></SidePanel>)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(window.location.hash).toBe('#build')
    rerender(<SidePanel title="t"><p>x</p></SidePanel>)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(window.location.hash).toBe('#start')
  })
})
