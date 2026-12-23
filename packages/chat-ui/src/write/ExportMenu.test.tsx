import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExportMenu } from './ExportMenu'

afterEach(cleanup)

describe('the readiness check inside Export', () => {
  it('says what is open above the formats, and Review or a format both work', () => {
    const review = vi.fn()
    const out = vi.fn()
    render(<ExportMenu disabled={false} open={['2 claims without a source', '1 comment open']} onReview={review} onExport={out} />)
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.getByText('2 claims without a source, 1 comment open')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Review' }))
    expect(review).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }))
    expect(out).toHaveBeenCalledWith('markdown', false)
  })

  it('shows only the formats when nothing is open', () => {
    render(<ExportMenu disabled={false} onExport={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.queryByText(/export anyway/)).toBeNull()
  })

  it('offers sources only when there are some, and passes the choice on', () => {
    const out = vi.fn()
    render(<ExportMenu disabled={false} sources={2} onExport={out} />)
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('menuitemcheckbox'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Word (.docx)' }))
    expect(out).toHaveBeenCalledWith('word', true)
  })
})

it('offers "Copy formatted" next to the file formats (WR-01)', () => {
  const onExport = vi.fn()
  render(<ExportMenu disabled={false} onExport={onExport} />)
  fireEvent.click(screen.getByRole('button', { name: 'Export' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Copy formatted' }))
  expect(onExport).toHaveBeenCalledWith('copy', false)
})
