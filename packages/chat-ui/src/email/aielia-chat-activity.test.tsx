import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AielaChat } from './AielaChat'

const events = [{ kind: 'step' as const, text: 'Filing: 12 inbox threads' }, { kind: 'model_end' as const, n: 1, label: 'review', ms: 900, system: 's', prompt: 'p', response: 'r' }]
const base = { lines: [], input: '', onInput: () => undefined, onSend: () => undefined }

describe('AielaChat activity', () => {
  it('while a task runs its activity is inside the chat, in the working line', () => {
    render(<AielaChat {...base} working="filing suggestions" activity={events} />)
    const li = screen.getByRole('status')
    expect(li.textContent).toContain('Aielia is working: filing suggestions')
    expect(li.querySelector('details')).toBeTruthy()
    expect(li.textContent).toContain('Filing: 12 inbox threads')
  })
  it('when nothing runs there is no activity panel, whatever was passed', () => {
    render(<AielaChat {...base} activity={events} />)
    expect(screen.queryByText(/What Aielia is doing/)).toBeNull()
  })
})
