import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AielaChat } from './AielaChat'

const base = { lines: [], input: '', onInput: () => undefined, onSend: () => undefined }

describe('the Email chat is the shared chat pane', () => {
  it('picks a model in its header, and has no picker where there is no model', () => {
    const onChange = vi.fn()
    const { rerender } = render(<AielaChat {...base} model={{ value: 'a', suggestions: ['a', 'b'], onChange }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Model for the chat: choose from the list' }))
    fireEvent.click(screen.getByRole('button', { name: 'b' }))
    expect(onChange).toHaveBeenCalledWith('b')
    rerender(<AielaChat {...base} />)
    expect(screen.queryByLabelText('Model for the chat')).toBeNull()
  })
  it('a question in flight can be stopped', () => {
    const onStop = vi.fn()
    render(<AielaChat {...base} busy onStop={onStop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onStop).toHaveBeenCalled()
  })
})
