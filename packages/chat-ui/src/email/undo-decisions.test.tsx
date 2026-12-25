import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SampleMailboxView } from './SampleMailboxView'
import { createSampleMailbox } from './sample-mode'
import { forgetKept } from './kept'

afterEach(() => { cleanup(); localStorage.clear(); forgetKept() })

const all = (name: RegExp | string) => screen.queryAllByRole('button', { name, hidden: true })
const mount = (sample: Awaited<ReturnType<typeof createSampleMailbox>>) => render(<SampleMailboxView sample={sample} onConnect={() => undefined} />)
const todo = () => fireEvent.click(all(/^To do/)[0]!)
const noReplies = () => all(/^No reply needed:/).map((b) => b.getAttribute('aria-label')!)
const undoButtons = () => all('Undo')
const key = `aielia-email-todo:`
const stored = () => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith(key)) ?? '') ?? '[]') as { threadId: string; kind: string; at: string }[]

describe('Undo of "No reply needed"', () => {
  it('brings the item back and leaves no correction behind, by button and after the screen is drawn again', async () => {
    const sample = await createSampleMailbox()
    const first = mount(sample)
    todo()
    await waitFor(() => expect(noReplies().length).toBeGreaterThan(0))
    const before = noReplies()
    fireEvent.click(all(before[0]!)[0]!)
    await waitFor(() => expect(noReplies()).toHaveLength(before.length - 1))
    first.unmount()
    mount(sample)
    todo()
    const panel = () => document.querySelector<HTMLElement>('.email-todo')!
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Undo', hidden: true })).toBeTruthy())
    fireEvent.click(within(panel()).getByRole('button', { name: 'Undo', hidden: true }))
    await waitFor(() => expect(noReplies()).toEqual(before))
    expect(stored()).toEqual([])
    expect(undoButtons()).toHaveLength(0)
  })

  it('puts an earlier answer for the conversation back exactly, and the z key does it too', async () => {
    const sample = await createSampleMailbox()
    const probe = mount(sample)
    todo()
    await waitFor(() => expect(noReplies().length).toBeGreaterThan(0))
    const name = noReplies()[0]!
    fireEvent.click(all(name)[0]!)
    const [made] = stored()
    probe.unmount()
    forgetKept()
    // An answer older than the last message no longer counts, so the item is listed again.
    const old = { ...made!, at: '2000-01-01T00:00:00.000Z' }
    localStorage.setItem(Object.keys(localStorage).find((k) => k.startsWith(key))!, JSON.stringify([old]))
    mount(sample)
    todo()
    await waitFor(() => expect(noReplies()).toContain(name))
    fireEvent.click(all(name)[0]!)
    await waitFor(() => expect(noReplies()).not.toContain(name))
    act(() => { fireEvent.keyDown(document.body, { key: 'z' }) })
    await waitFor(() => expect(noReplies()).toContain(name))
    expect(stored()).toEqual([old])
  })
})

describe('Undo of "Not spam"', () => {
  const notSpam = () => all(/^Not spam:/).map((b) => b.getAttribute('aria-label')!)

  it('lists the thread as probably spam again, also after the screen is drawn again', async () => {
    const sample = await createSampleMailbox()
    const first = mount(sample)
    const before = notSpam()
    fireEvent.click(all(before[0]!)[0]!)
    expect(notSpam()).toHaveLength(before.length - 1)
    expect(undoButtons()).toHaveLength(1)
    first.unmount()
    mount(sample)
    fireEvent.click(undoButtons()[0]!)
    expect(notSpam()).toEqual(before)
    expect(undoButtons()).toHaveLength(0)
  })

  it('is the one Undo offered after an earlier mail change, whose Undo comes back once it is taken', async () => {
    const sample = await createSampleMailbox()
    mount(sample)
    const before = notSpam()
    act(() => { fireEvent.keyDown(document.body, { key: 'j' }) })
    act(() => { fireEvent.keyDown(document.body, { key: 'e' }) })
    await waitFor(() => expect(screen.getByText(/^Archived/)).toBeTruthy())
    fireEvent.click(all(before[0]!)[0]!)
    expect(screen.getByText(/as not spam\.$/)).toBeTruthy()
    expect(undoButtons().filter((b) => b.closest('.mail-done'))).toHaveLength(1)
    fireEvent.click(undoButtons().find((b) => b.closest('.mail-done'))!)
    expect(notSpam()).toEqual(before)
    expect(screen.getByText(/^Archived/)).toBeTruthy()
  })

  it('does not reach another account', async () => {
    const sample = await createSampleMailbox()
    const account = sample.provider.account
    const other = { ...sample, provider: Object.assign(Object.create(sample.provider) as typeof sample.provider, { account: { ...account, id: 'other-account' } }) }
    const first = mount(sample)
    const before = notSpam()
    fireEvent.click(all(before[0]!)[0]!)
    first.unmount()
    const second = mount(other)
    expect(undoButtons()).toHaveLength(0)
    expect(notSpam()).toEqual(before)
    second.unmount()
    mount(sample)
    expect(notSpam()).toHaveLength(before.length - 1)
    expect(undoButtons()).toHaveLength(1)
  })
})
