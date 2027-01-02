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
  it('has the app on the canvas and one bar of four controls above it: the app menu, the action menu, Check and Settings', () => {
    render(<WorkspaceHome />)
    const bar = screen.getByLabelText('The studio')
    expect(within(bar).getByRole('button', { name: /▾$|^(Document triage|My app)/ })).toBeTruthy()
    expect(within(bar).getByLabelText('Action')).toBeTruthy()
    expect(within(bar).getByRole('button', { name: /^Check/ })).toBeTruthy()
    expect(within(bar).getByRole('button', { name: 'Settings' })).toBeTruthy()
    expect(within(bar).queryByRole('link', { name: 'Compare' })).toBeNull()
    expect(screen.getByRole('region', { name: 'The app on the canvas' })).toBeTruthy()
  })

  it('keeps everything done to the app as a whole in the app menu', () => {
    render(<WorkspaceHome />)
    const bar = screen.getByLabelText('The studio')
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(within(bar).getByRole('button', { name: /^(Document triage|My app)/ }))
    const menu = screen.getByRole('menu', { name: 'The app' })
    const names = within(menu).getAllByRole('menuitem').map((m) => m.textContent)
    expect(names.slice(0, 5)).toEqual(['New app', 'Sample apps…', 'Describe an app in words…', 'Open the flow editor…', 'Open a design file…'])
    expect(names[5]).toMatch(/^Save .+\.app\.json$/)
    expect(names.slice(6)).toEqual(['Download the code (for developers)', 'Compare versions', 'Import an agent…'])
    expect(within(menu).getByRole('menuitem', { name: 'Open the flow editor…' }).getAttribute('href')).toBe('#canvas')
    expect(within(menu).getByRole('menuitem', { name: 'Describe an app in words…' }).getAttribute('href')).toBe('#build')
    expect(within(menu).getByRole('menuitem', { name: 'Sample apps…' }).getAttribute('href')).toBe('#apps')
    expect(within(menu).getByRole('menuitem', { name: 'Compare versions' }).getAttribute('href')).toBe('#compare')
    expect(within(menu).getByRole('menuitem', { name: 'Import an agent…' }).getAttribute('href')).toBe('#import')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows no form and no page of text: the design form is not on the page', () => {
    render(<WorkspaceHome />)
    expect(screen.getAllByLabelText('Find a part').length).toBe(1)
    expect(screen.queryByRole('heading', { name: 'Identity' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'What do you want to do?' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens Settings as a popup over the canvas, with the form in it, and closes it again', () => {
    render(<WorkspaceHome />)
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(within(dialog).queryByLabelText('Filter parts')).toBeNull()
    expect(within(dialog).getByRole('heading', { name: 'Identity' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'The app on the canvas' })).toBeTruthy()
  })

  it('opens Check as a popup, and the canvas behind a popup is inert', () => {
    const { container } = render(<WorkspaceHome />)
    expect(container.querySelector('.home-behind')?.hasAttribute('inert')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /^Check/ }))
    expect(screen.getByRole('dialog', { name: 'Check' })).toBeTruthy()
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
