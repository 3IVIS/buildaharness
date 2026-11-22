import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AielaChat } from './AielaChat'

const base = { lines: [], input: '', onInput: () => undefined, onSend: () => undefined }

describe('AielaChat progress', () => {
  it('while a task runs the working line shows how many emails are done, with a bar', () => {
    render(<AielaChat {...base} working="filing suggestions" progress={{ label: 'Reviewing mail', done: 120, total: 266 }} />)
    const li = screen.getByRole('status')
    expect(li.textContent).toContain('Aielia is working: filing suggestions')
    expect(li.textContent).toContain('Reviewing mail: 120 of 266')
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('120')
    expect(li.textContent).not.toMatch(/model #/)
  })
  it('never shows more done than the total, and nothing when no task runs', () => {
    const { rerender } = render(<AielaChat {...base} working="x" progress={{ label: 'Reviewing mail', done: 30, total: 20 }} />)
    expect(screen.getByRole('status').textContent).toContain('20 of 20')
    rerender(<AielaChat {...base} progress={{ label: 'Reviewing mail', done: 5, total: 20 }} />)
    expect(screen.queryByRole('progressbar')).toBeNull()
  })
})
