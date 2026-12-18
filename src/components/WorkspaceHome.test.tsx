import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { WorkspaceHome } from './WorkspaceHome'

// the canvas measures its box: jsdom has no layout, so it needs a stand-in
beforeAll(() => {
  class RO { observe(): void {} unobserve(): void {} disconnect(): void {} }
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  ;(globalThis as unknown as { DOMMatrixReadOnly: unknown }).DOMMatrixReadOnly = class { m22 = 1 }
})
afterEach(cleanup)

describe('the first page is the canvas', () => {
  it('has the app on the canvas and one bar of controls above it', () => {
    render(<WorkspaceHome />)
    const bar = screen.getByLabelText('The studio')
    expect(within(bar).getByRole('link', { name: 'Build' }).getAttribute('href')).toBe('#build')
    expect(within(bar).getByRole('link', { name: 'Ready-made apps' }).getAttribute('href')).toBe('#run')
    expect(within(bar).getByRole('link', { name: 'Compare' }).getAttribute('href')).toBe('#compare')
    expect(within(bar).getByRole('link', { name: 'Import' }).getAttribute('href')).toBe('#import')
    expect(within(bar).getByRole('button', { name: 'Cases' })).toBeTruthy()
    expect(within(bar).getByRole('button', { name: 'Settings' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'The app on the canvas' })).toBeTruthy()
  })

  it('shows no form and no page of text: the design form is not on the page', () => {
    render(<WorkspaceHome />)
    expect(screen.queryByLabelText('Filter parts')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Identity' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'What do you want to do?' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens Settings as a popup over the canvas, with the form in it, and closes it again', () => {
    render(<WorkspaceHome />)
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(within(dialog).getByLabelText('Filter parts')).toBeTruthy()
    expect(within(dialog).getByRole('heading', { name: 'Identity' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'The app on the canvas' })).toBeTruthy()
  })

  it('opens Cases as a popup, and the canvas behind a popup is inert', () => {
    const { container } = render(<WorkspaceHome />)
    expect(container.querySelector('.home-behind')?.hasAttribute('inert')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Cases' }))
    expect(screen.getByRole('dialog', { name: 'Cases' })).toBeTruthy()
    expect(container.querySelector('.home-behind')?.hasAttribute('inert')).toBe(true)
  })

  it('makes the workspace inert while a panel is open, and not otherwise', () => {
    const { container, rerender } = render(<WorkspaceHome />)
    expect(container.querySelector('.workspace-behind')?.hasAttribute('inert')).toBe(false)
    rerender(<WorkspaceHome panel={<p>panel</p>} />)
    expect(container.querySelector('.workspace-behind')?.hasAttribute('inert')).toBe(true)
    expect(container.querySelector('.workspace-behind')?.contains(screen.getByText('panel'))).toBe(false)
  })

  it('steps aside for the flow editor, which needs the canvas for itself', () => {
    render(<WorkspaceHome canvasPaused />)
    expect(screen.queryByRole('region', { name: 'The app on the canvas' })).toBeNull()
  })
})
