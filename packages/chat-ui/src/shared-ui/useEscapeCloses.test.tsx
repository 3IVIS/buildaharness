import { cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEscapeCloses } from './useEscapeCloses'

afterEach(cleanup)

function Panel({ close }: { close: () => void }): React.JSX.Element {
  const main = useRef<HTMLDivElement>(null)
  useEscapeCloses(true, main, close)
  return <div ref={main}><div className="write__panel"><input type="checkbox" aria-label="tick" /><input aria-label="words" defaultValue="typed" /></div></div>
}

describe('Escape on an open side panel', () => {
  it('closes it from a box to tick, and leaves it open over a field with text', () => {
    const close = vi.fn()
    const view = render(<Panel close={close} />)
    view.getByLabelText('words').focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(close).not.toHaveBeenCalled()
    view.getByLabelText('tick').focus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
  })
})
