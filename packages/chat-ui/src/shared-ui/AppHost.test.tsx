import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppHost } from './AppHost'

describe('a screen opened inside the desktop app', () => {
  const host = (load: () => Promise<string>, keep: boolean): React.JSX.Element => (
    <AppHost name="Write" opening="Opening…" load={load} onClose={() => {}} keepWhileLoading={keep}>
      {(value) => <p>{value}</p>}
    </AppHost>
  )

  it.each([[true, 'stays up'], [false, 'is cleared']])('keeping %s: the open screen %s while it is built again', async (keep) => {
    const view = render(host(() => Promise.resolve('first'), keep))
    await screen.findByText('first')
    view.rerender(host(() => new Promise<string>(() => {}), keep))
    expect(screen.queryByText('first') !== null).toBe(keep)
    expect(screen.queryByText('Opening…') !== null).toBe(!keep)
  })
})
