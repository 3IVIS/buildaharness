import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ModelKeyPanel } from './ModelKeyPanel'
import { studioKey, studioProvider } from './session-key'

afterEach(() => { cleanup(); studioKey.clear(); studioProvider.set('anthropic') })

describe('your model key', () => {
  it('offers the four providers, shows how to get a key for the one chosen, and says the key is not stored', () => {
    render(<ModelKeyPanel />)
    const options = [...(screen.getByLabelText('Provider') as HTMLSelectElement).options].map((o) => o.value)
    expect([...options].sort()).toEqual(['anthropic', 'deepseek', 'openai', 'openrouter'])
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openrouter' } })
    expect(studioProvider.get()).toBe('openrouter')
    expect(studioProvider.chosen).toBe(true)
    expect(screen.getByText('How to get your OpenRouter key')).toBeTruthy()
    expect(screen.getByText(/The key is not stored/)).toBeTruthy()
  })

  it('holds the key for the whole session only in memory, and refuses a key of another provider', () => {
    render(<ModelKeyPanel />)
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-or-v1-0123456789abcdef0123456789' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    expect(screen.getByRole('alert').textContent).toMatch(/OpenRouter key, not an Anthropic one/)
    expect(studioKey.present).toBe(false)
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openrouter' } })
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-or-v1-0123456789abcdef0123456789' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    expect(studioKey.present).toBe(true)
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('sk-or-v1')
  })
})
