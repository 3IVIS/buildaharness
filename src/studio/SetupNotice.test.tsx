import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SetupNotice } from './SetupNotice'
import { Run } from './RunSurface'
import { AppPicker } from './AppPicker'
import { toy } from './run-fixture'
import { chooseApp, adoptChosenApp, currentApp, startedWith } from './current-app'
import { studioKey } from './session-key'

afterEach(() => { cleanup(); studioKey.clear(); chooseApp(undefined); adoptChosenApp() })

describe('the notice above the canvas', () => {
  it('shows nothing for an app that is not a ready-made one', () => {
    render(<SetupNotice templates={[toy({ keys: [] })]} />)
    expect(screen.queryByRole('status', { name: 'Not set up yet' })).toBeNull()
  })

  it('lists only what blocks a run, links to the setup popup, and goes away once it is set up', async () => {
    const template = toy({ keys: [] })
    startedWith('toy')
    expect(currentApp.get()).toBe('toy')
    render(<><SetupNotice templates={[template]} /><Run template={template} /></>)
    const notice = await screen.findByRole('status', { name: 'Not set up yet' })
    expect(notice.textContent).toContain('a model key and documents')
    expect(notice.textContent).not.toMatch(/cases|code/i)
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('#run')
    await waitFor(() => expect((screen.getByRole('button', { name: 'count' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(screen.getByLabelText('Add documents'), { target: { files: [new File(['A'], 'a.txt', { type: 'text/plain' })] } })
    await waitFor(() => expect(screen.getByRole('status', { name: 'Not set up yet' }).textContent).toContain('Not set up yet: a model key.'))
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-ant-notice-key-0123456789' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use for this tab' }))
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Not set up yet' })).toBeNull())
    await act(async () => { chooseApp(undefined); adoptChosenApp() })
  })
})

describe('the sample app chooser', () => {
  it('says so plainly when no sample app was built into this copy', () => {
    render(<AppPicker />)
    expect(screen.getByText(/No sample apps were built|Pick one to see it/)).toBeTruthy()
  })
})
