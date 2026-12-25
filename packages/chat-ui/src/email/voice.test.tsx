import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { loadVoiceProfile, renderWholeVoiceForPrompt } from '@buildaharness/runtime/mail'
import { localStorageSettings } from './email-settings-store'
import { VoiceSettings } from './VoiceSettings'

afterEach(() => localStorage.clear())

describe('the writing style', () => {
  it('keeps what the person writes, fills only empty fields from sent mail, and is what a draft is given', async () => {
    render(<VoiceSettings accountId="a1" onLearn={async (p) => ({ status: 'derived', profile: { ...p, colleague: { ...p.colleague, voice: 'short' } }, filled: ['colleague.voice'] })} />)
    const greeting = (): HTMLInputElement => screen.getByLabelText('Greeting, to colleagues') as HTMLInputElement
    fireEvent.change(greeting(), { target: { value: 'Hi both' } })
    fireEvent.blur(greeting())
    fireEvent.click(screen.getByRole('button', { name: 'Learn from my sent mail' }))
    await waitFor(() => expect((screen.getByLabelText('How you write, to colleagues') as HTMLInputElement).value).toBe('short'))
    expect(greeting().value).toBe('Hi both')
    const text = renderWholeVoiceForPrompt(await loadVoiceProfile(localStorageSettings(), 'a1'))
    expect(text).toContain('greeting: Hi both (set by the user)')
    expect(text).toContain('voice: short (observed')
    expect(renderWholeVoiceForPrompt(await loadVoiceProfile(localStorageSettings(), 'other'))).toBe('')
  })
})
