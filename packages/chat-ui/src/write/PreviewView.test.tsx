import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreviewView } from './PreviewView'

afterEach(cleanup)

describe('the formatted preview', () => {
  it('shows headings and lists, and a click on a paragraph asks to edit it', () => {
    const edit = vi.fn()
    const md = '# Title\n\n- one\n- two\n\nA paragraph with **weight**.'
    render(<PreviewView markdown={md} onEdit={edit} />)
    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(screen.getByText('weight'))
    expect(edit).toHaveBeenCalledWith(md.indexOf('A paragraph'))
  })
})
