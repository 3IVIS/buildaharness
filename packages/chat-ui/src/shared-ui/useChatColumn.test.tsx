import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react'
import { CUT_SHORT, resetChatSessions, useChatColumn, type ChatReply } from './useChatColumn'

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

  it('says Stop was heard until the job ends, also on a screen opened again', async () => {
    let answer: (r: ChatReply) => void = () => undefined
    function Stopping(): React.JSX.Element {
      const chat = useChatColumn({ name: 'stopping', longNote: 'A long one.', send: (_m, turn) => { turn.progress('Working', { steps: [] }); return new Promise((r) => { answer = r }) }, model: '', suggestions: [], onModel: () => undefined })
      return (
        <>
          <button type="button" onClick={() => chat.say('go')}>Say</button>
          <button type="button" onClick={chat.onStop}>Stop</button>
          <output>{chat.progress ? `${chat.progress.stopping ? 'stopping' : 'working'}. ${chat.progress.longNote}` : 'idle'}</output>
        </>
      )
    }
    const first = render(<Stopping />)
    await act(async () => undefined)
    fireEvent.click(screen.getByText('Say'))
    expect(screen.getByText('working. A long one.')).toBeTruthy()
    fireEvent.click(screen.getByText('Stop'))
    expect(screen.getByText('stopping. A long one.')).toBeTruthy()
    first.unmount()
    render(<Stopping />)
    expect(screen.getByText('stopping. A long one.')).toBeTruthy()
    await act(async () => answer({ text: 'done' }))
    expect(screen.getByText('idle')).toBeTruthy()
  })
})

describe('a page closed while a job runs', () => {
  it('says so on the next visit, also when the closing page saw the request fail', async () => {
    let fail: (e: Error) => void = () => undefined
    const send = (): Promise<ChatReply> => new Promise((_r, reject) => { fail = reject })
    render(<Screen send={send} />)
    await act(async () => undefined)
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'do it' } })
    fireEvent.click(screen.getByText('Send'))
    // The browser's order on a reload: the page is told it is going, then its requests are ended.
    window.dispatchEvent(new Event('pagehide'))
    await act(async () => fail(new TypeError('Failed to fetch')))
    cleanup()
    resetChatSessions()
    window.dispatchEvent(new Event('pageshow'))
    render(<Screen send={send} />)
    expect(await screen.findByText(CUT_SHORT)).toBeTruthy()
  })
})

describe('kept lines that cannot be read', () => {
  it('are not written over by what is said in this visit, and are read on the next one', async () => {
    resetChatSessions()
    let fails = true
    const stored = [{ id: 1, from: 'aielia' as const, text: 'from last week' }]
    const save = vi.fn()
    function Reading(): React.JSX.Element {
      const chat = useChatColumn({ name: 'reading', send: async () => ({ text: 'done' }), model: '', suggestions: [], onModel: () => undefined, kept: { load: async () => { if (fails) throw new Error('busy database'); return stored }, save } })
      return (
        <>
          <button type="button" onClick={() => chat.say('go')}>Say</button>
          <ul>{chat.lines.map((l) => <li key={l.id}>{l.text}</li>)}</ul>
        </>
      )
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const first = render(<Reading />)
    await act(async () => undefined)
    await act(async () => { fireEvent.click(screen.getByText('Say')) })
    expect(screen.getByText('done')).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
    first.unmount()
    fails = false
    render(<Reading />)
    await act(async () => undefined)
    expect(save.mock.calls.at(-1)![0].map((l: { text: string }) => l.text)).toEqual(['from last week', 'go', 'done'])
    warn.mockRestore()
  })
})
