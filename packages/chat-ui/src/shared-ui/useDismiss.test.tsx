import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RowMenu } from './RowMenu'

afterEach(cleanup)

// What WKWebView does on a press of a menu item inside a focusable part of the page (the focus keeper gives one a tabindex): focus moves to that
// part between mousedown and mouseup. jsdom does not do that by itself, so the events are sent as WebKit was seen to send them.
describe('a menu inside a focusable part of the page', () => {
  const draw = (pick: () => void) => render(
    <>
      <div data-testid="around" tabIndex={-1}><RowMenu label="Task" summary="Ask or do…"><button type="button" onClick={pick}>Spam check</button></RowMenu></div>
      <button type="button">Elsewhere</button>
    </>,
  )
  const menu = (): HTMLDetailsElement => screen.getByLabelText('Task').closest('details')!

  it('stays open while an item is pressed, so the pick arrives', () => {
    const pick = vi.fn()
    draw(pick)
    menu().open = true
    const item = screen.getByRole('button', { name: 'Spam check' })
    fireEvent.pointerDown(item)
    fireEvent.focusIn(screen.getByTestId('around'))
    expect(menu().open).toBe(true)
    fireEvent.click(item)
    expect(pick).toHaveBeenCalledTimes(1)
  })

  it('takes the default off a press on an item, so the focus stays and nothing is selected, and leaves fields alone', () => {
    render(<RowMenu label="Task"><button type="button">Spam check</button><input aria-label="Name" /></RowMenu>)
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Spam check' }))).toBe(false)
    expect(fireEvent.mouseDown(screen.getByLabelText('Name'))).toBe(true)
  })

  it('still closes when the focus or a press goes elsewhere, the surrounding part included', () => {
    draw(() => undefined)
    for (const leave of [() => fireEvent.focusIn(screen.getByRole('button', { name: 'Elsewhere' })), () => fireEvent.pointerDown(screen.getByTestId('around'))]) {
      menu().open = true
      leave()
      expect(menu().open).toBe(false)
    }
  })
})
