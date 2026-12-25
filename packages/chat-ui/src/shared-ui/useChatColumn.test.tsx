import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react'
import { useChatColumn, type ChatReply } from './useChatColumn'

// A named column's job and its reply outlive the screen that started it.
afterEach(cleanup)
const kept: string[][] = []

function Screen({ send }: { send: () => Promise<ChatReply> }): React.JSX.Element {
  const chat = useChatColumn({ name: 'test', send, model: '', suggestions: [], onModel: () => undefined, kept: { load: async () => undefined, save: (lines) => void kept.push(lines.map((l) => l.text)) } })
  return (
    <>
      <input aria-label="Message" value={chat.input} onChange={(e) => chat.onInput(e.target.value)} />
      <button type="button" onClick={chat.onSend}>Send</button>
      <output>{chat.busy ? 'busy' : 'idle'}</output>
      <ul>{chat.lines.map((l) => <li key={l.id}>{l.text}</li>)}</ul>
    </>
  )
}

describe('a named chat column', () => {
  it('keeps the running job over the screen going away, shows it on return and keeps its reply', async () => {
    let answer: (r: ChatReply) => void = () => undefined
    const send = (): Promise<ChatReply> => new Promise((r) => { answer = r })
    const first = render(<Screen send={send} />)
    await act(async () => undefined)
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'do it' } })
    fireEvent.click(screen.getByText('Send'))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'next one' } })
    first.unmount()
    render(<Screen send={send} />)
    expect(screen.getByText('busy')).toBeTruthy()
    expect(screen.getByLabelText('Message')).toHaveProperty('value', 'next one')
    await act(async () => answer({ text: 'done' }))
    expect(screen.getByText('done')).toBeTruthy()
    expect(kept.at(-1)).toEqual(['do it', 'done'])
  })
})
