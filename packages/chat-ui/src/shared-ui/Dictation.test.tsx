import { act, render, screen, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DictationButton, DICTATION_NOTICE } from './Dictation'

class FakeRecognition {
  static last: FakeRecognition
  continuous = false
  interimResults = false
  lang = ''
  onresult: ((e: unknown) => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  started = false
  constructor() { FakeRecognition.last = this }
  start(): void { this.started = true }
  stop(): void { this.onend?.() }
  abort(): void {}
}
const w = window as unknown as { SpeechRecognition?: unknown }

describe('DictationButton', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => { delete w.SpeechRecognition })

  it('is not there without speech recognition', () => {
    const { container } = render(<DictationButton value="" onText={() => undefined} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says where the audio goes before the first recording, then adds what was said to the message', () => {
    w.SpeechRecognition = FakeRecognition
    let text = 'Buy'
    render(<DictationButton value={text} onText={(next) => { text = next }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(screen.getByRole('dialog')).toHaveTextContent(DICTATION_NOTICE)
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    expect(FakeRecognition.last.started).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('usually on its maker’s servers')
    act(() => FakeRecognition.last.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: ' milk ' }], { isFinal: true })] }))
    expect(text).toBe('Buy milk')
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('puts the listening note above the whole compose box, not over it', () => {
    w.SpeechRecognition = FakeRecognition
    localStorage.setItem('aielia.dictationNotice', '1')
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.hasAttribute('data-popup-over') ? 400 : 600
      return { top, bottom: top + 40, left: 0, right: 40 } as DOMRect
    })
    render(<div data-popup-over><DictationButton value="" onText={() => undefined} /></div>)
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(screen.getByRole('status').style.bottom).toBe(`${window.innerHeight - 400 + 6}px`)
    rect.mockRestore()
  })

  it('says why it stopped', () => {
    w.SpeechRecognition = FakeRecognition
    localStorage.setItem('aielia.dictationNotice', '1')
    render(<DictationButton value="" onText={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    act(() => { FakeRecognition.last.onerror?.({ error: 'not-allowed' }); FakeRecognition.last.onend?.() })
    expect(screen.getByRole('status')).toHaveTextContent('The microphone is not allowed')
  })

  it('closes its question on Escape and on a press elsewhere', () => {
    w.SpeechRecognition = FakeRecognition
    render(<><p>elsewhere</p><DictationButton value="" onText={() => undefined} /></>)
    const mic = screen.getByRole('button', { name: 'Dictate' })
    fireEvent.click(mic)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mic).toHaveFocus()
    fireEvent.click(mic)
    fireEvent.pointerDown(screen.getByText('elsewhere'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
