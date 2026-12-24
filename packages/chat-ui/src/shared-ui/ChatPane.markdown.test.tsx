import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ChatPane } from './ChatPane'

const props = { model: '', suggestions: [], onModel: () => undefined, input: '', onInput: () => undefined, busy: false, shown: true, onSend: () => undefined, onClose: () => undefined }

describe('ChatPane answers', () => {
  it('shows bold and heading marks as bold text, and leaves what the person typed as typed (PL-T18, RO-T11)', () => {
    const { container } = render(<ChatPane {...props} lines={[
      { id: 1, from: 'aielia', text: '## Waiting on the venue\nStep **Book the venue** blocks **Invite people**.' },
      { id: 2, from: 'you', text: 'what about **this**?' },
    ]} />)
    expect(container.querySelector('.write__line h2')!.textContent).toBe('Waiting on the venue')
    expect([...container.querySelectorAll('strong')].map((e) => e.textContent)).toEqual(['Book the venue', 'Invite people'])
    expect(container.querySelector('.write__line--aielia')!.textContent).not.toContain('*')
    expect(container.querySelector('.write__line--you')!.textContent).toContain('**this**')
  })
  it('shows lists, tables and code blocks, keeps lines apart, and loads no image and runs no HTML', () => {
    const { container } = render(<ChatPane {...props} lines={[
      { id: 1, from: 'aielia', text: 'first line\nsecond line\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nconst x = 1\n```\n\n![pic](https://evil.example/leak?d=1) <img src="https://evil.example/x"> [site](https://example.org)' },
      { id: 2, from: 'you', text: '- not a list' },
    ]} />)
    expect(container.querySelectorAll('.write__line--aielia li')).toHaveLength(2)
    expect(container.querySelector('table')).not.toBeNull()
    expect(container.querySelector('.bubble__code-lang')!.textContent).toBe('js')
    expect(container.querySelector('br')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('.write__line a')).toBeNull()
    expect(container.textContent).toContain('site (https://example.org)')
    expect(container.querySelector('.write__line--you')!.textContent).toBe('- not a list')
  })
})
