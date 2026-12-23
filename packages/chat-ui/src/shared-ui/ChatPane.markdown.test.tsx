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
    expect([...container.querySelectorAll('strong')].map((e) => e.textContent)).toEqual(['Waiting on the venue', 'Book the venue', 'Invite people'])
    expect(container.querySelector('.write__line--aielia')!.textContent).not.toContain('*')
    expect(container.querySelector('.write__line--you')!.textContent).toContain('**this**')
  })
})
