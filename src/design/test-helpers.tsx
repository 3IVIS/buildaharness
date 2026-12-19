// Test helpers for the design surface. The canvas is the home screen and the design form lives in the Settings popup, so a test that edits
// the form renders the surface and opens Settings first; one that reads the problems or the export check opens the Check popup.
import { fireEvent, render, screen, within, type RenderResult } from '@testing-library/react'
import type { ReactElement } from 'react'

/** jsdom has no layout: the canvas measures its box, so it needs stand-ins for what the browser gives it. */
function canvasStubs(): void {
  const g = globalThis as unknown as Record<string, unknown>
  if (!g.ResizeObserver) g.ResizeObserver = class { observe(): void {} unobserve(): void {} disconnect(): void {} }
  if (!g.DOMMatrixReadOnly) g.DOMMatrixReadOnly = class { m22 = 1 }
}

/** Renders the design surface with the Settings popup open, which is where the design form is. */
export function renderDesign(ui: ReactElement): RenderResult {
  canvasStubs()
  const result = render(ui)
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  return result
}

/** Closes the popup that is open and opens Check (the problems, the cases, Ask for a change and the export check). */
export function showCheck(): void {
  const open = screen.queryByRole('dialog')
  if (open) fireEvent.click(within(open).getByRole('button', { name: 'Close' }))
  fireEvent.click(screen.getByRole('button', { name: /^Check/ }))
}

/** Queries inside the Settings popup (the palette on the canvas lists the same parts, so a bare screen query finds them twice). */
export function inSettings() {
  return within(screen.getByRole('dialog', { name: 'Settings' }))
}

/** Opens Settings from the bar (closing whatever popup is open). */
export function showSettings(): void {
  const open = screen.queryByRole('dialog')
  if (open) fireEvent.click(within(open).getByRole('button', { name: 'Close' }))
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
}

/** Presses an entry of the app menu. */
export function appMenu(entry: string): void {
  fireEvent.click(document.querySelector('.app-menu__button') as HTMLElement)
  fireEvent.click(screen.getByRole('menuitem', { name: entry }))
}
