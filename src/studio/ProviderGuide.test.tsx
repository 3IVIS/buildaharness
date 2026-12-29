import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ProviderGuide } from './ProviderGuide'

afterEach(cleanup)

describe('how to get a key', () => {
  it.each([
    ['anthropic', 'Anthropic (Claude)', 'https://console.anthropic.com/settings/keys'],
    ['openai', 'OpenAI (ChatGPT models)', 'https://platform.openai.com/api-keys'],
    ['openrouter', 'OpenRouter', 'https://openrouter.ai/keys'],
    ['deepseek', 'DeepSeek', 'https://platform.deepseek.com/api_keys'],
  ])('has numbered steps and a link to make the key for %s', (backend, name, url) => {
    render(<ProviderGuide backend={backend} />)
    expect(screen.getByText(`How to get your ${name} key`)).toBeTruthy()
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(3)
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href') === url)!
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('says nothing for a provider with no directions (a proxy, a local program)', () => {
    const { container } = render(<ProviderGuide backend="proxy" />)
    expect(container.textContent).toBe('')
  })
})
