import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConnectionSettings } from './ConnectionSettings'
import { DialogProvider } from './dialogs'
import { answerDialog, declineDialog } from '../write/dialog-test-utils'

describe('connection settings', () => {
  it('saves only when something changed and a key is present, and offers the optional page-reading fields', async () => {
    const onSave = vi.fn()
    render(<DialogProvider><ConnectionSettings value={{ provider: 'anthropic', apiKey: 'k1' }} onSave={onSave} /></DialogProvider>)
    const save = screen.getByRole('button', { name: 'Save connection' })
    expect(save).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText('Provider'), 'openai')
    await userEvent.click(screen.getByText(/Web pages and sources/))
    await userEvent.type(screen.getByLabelText('Proxy address'), 'https://p.test')
    expect(save).toBeEnabled()
    await userEvent.click(save)
    expect(onSave).toHaveBeenCalledWith({ provider: 'openai', apiKey: 'k1', pagesUrl: 'https://p.test' })
    expect(screen.queryByRole('button', { name: 'Forget these' })).toBeNull()
  })
  it('says so when the browser would not store the key', async () => {
    const onSave = vi.fn(() => { throw new Error('This browser would not store the key.') })
    render(<DialogProvider><ConnectionSettings value={{ provider: 'anthropic', apiKey: '' }} onSave={onSave} /></DialogProvider>)
    await userEvent.type(screen.getByLabelText('API key'), 'k2')
    await userEvent.click(screen.getByRole('button', { name: 'Save connection' }))
    expect(screen.getByRole('alert').textContent).toMatch(/would not store/)
    expect(screen.getByLabelText('API key')).toHaveValue('k2')
  })
  it('cannot save an empty key, and forgetting asks first', async () => {
    const onForget = vi.fn()
    render(<DialogProvider><ConnectionSettings value={{ provider: 'anthropic', apiKey: 'k1' }} onSave={vi.fn()} onForget={onForget} /></DialogProvider>)
    await userEvent.clear(screen.getByLabelText('API key'))
    expect(screen.getByRole('button', { name: 'Save connection' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Forget these' }))
    await declineDialog()
    expect(onForget).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Forget these' }))
    await answerDialog()
    await waitFor(() => expect(onForget).toHaveBeenCalledTimes(1))
  })
  it('offers a self-hosted proxy: it needs an address, not a key', async () => {
    const onSave = vi.fn()
    render(<DialogProvider><ConnectionSettings value={{ provider: 'anthropic', apiKey: 'k1' }} onSave={onSave} /></DialogProvider>)
    await userEvent.selectOptions(screen.getByLabelText('Provider'), 'proxy')
    const save = screen.getByRole('button', { name: 'Save connection' })
    expect(save).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Model proxy address'), 'http://localhost:8787')
    expect(save).toBeEnabled()
    await userEvent.click(save)
    expect(onSave).toHaveBeenCalledWith({ provider: 'proxy', apiKey: 'k1', modelUrl: 'http://localhost:8787' })
  })
  it('leaves out the page-reading and search fields on the first visit', () => {
    render(<DialogProvider><ConnectionSettings value={{ provider: 'anthropic', apiKey: '' }} onSave={vi.fn()} showWeb={false} /></DialogProvider>)
    expect(screen.queryByText(/Web pages and sources/)).toBeNull()
    expect(screen.queryByLabelText('Proxy address')).toBeNull()
  })
})
