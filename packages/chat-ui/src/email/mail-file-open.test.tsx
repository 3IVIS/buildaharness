import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useMailFile } from './MailFile'

function Host(): React.JSX.Element {
  const { button, sheet } = useMailFile()
  return <div>{button}{sheet}</div>
}

const eml = (subject: string) => `From: Ann <ann@example.com>\nSubject: ${subject}\nDate: Mon, 5 Jan 2026 10:00:00 +0000\n\nSee you.\n`
const choose = (name: string, text: string) => fireEvent.change(screen.getByLabelText('Choose a mail file'), { target: { files: [new File([text], name)] } })

describe('opening a mail file', () => {
  it('shows one message straight away, with a way to save it, and forgets it when closed', async () => {
    render(<Host />)
    choose('a.eml', eml('Lunch'))
    expect(await screen.findByRole('heading', { name: 'Lunch' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save this message' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close the mail file' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists a mailbox and opens a message from it', async () => {
    render(<Host />)
    choose('box.mbox', `From a@b\n${eml('One')}\nFrom a@b\n${eml('Two')}`)
    fireEvent.click(await screen.findByRole('button', { name: /Two/ }))
    expect(screen.getByRole('heading', { name: 'Two' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '← All messages' }))
    expect(screen.getByRole('button', { name: /One/ })).toBeTruthy()
  })

  it('says so when the file is not mail', async () => {
    render(<Host />)
    choose('notes.eml', 'just words')
    expect((await screen.findByRole('alert')).textContent).toContain('has no mail that can be read')
  })
})
