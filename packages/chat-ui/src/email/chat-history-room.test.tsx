import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ChatPane, type ChatLine } from '../shared-ui/ChatPane'

afterEach(cleanup)

describe('a request made from the menu stays in sight', () => {
  // jsdom lays nothing out: this holds the rule that keeps the history from being squeezed to nothing in a short window (checked in WebKit).
  it('gives the Email chat history a height of its own, and lets the column scroll instead', () => {
    const css = readFileSync(resolve(__dirname, 'email.css'), 'utf8')
    expect(css).toMatch(/\.write__pane\.achat \{ overflow-y: auto; \}/)
    expect(css).toMatch(/\.write__pane\.achat \.write__chat \{ flex: 1 0 min\(14rem, 40vh\)/)
  })

  it('brings a new request into view although the reader had scrolled up and a note follows it', () => {
    const pane = (lines: ChatLine[]) => <ChatPane shown lines={lines} input="" onInput={() => undefined} onSend={() => undefined} busy={false} />
    const first: ChatLine[] = [{ id: 1, from: 'aielia', text: 'Earlier' }]
    const { container, rerender } = render(pane(first))
    const list = container.querySelector('ul.write__chat') as HTMLUListElement
    Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 200 } })
    list.scrollTop = 0
    list.dispatchEvent(new Event('scroll', { bubbles: true }))
    rerender(pane([...first, { id: 2, from: 'you', text: 'Where should my mail go?' }, { id: 3, from: 'aielia', text: 'Only the last 30 days are downloaded.' }]))
    expect(list.scrollTop).toBe(900)
  })
})
