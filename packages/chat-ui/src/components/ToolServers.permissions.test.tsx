// Settings for outside tool servers: "run without asking" is a permission, so it must change only the tool ticked, and a server that cannot be
// read must not be added.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExternalServer } from '@buildaharness/aielia'
import { ToolServers } from './ToolServers'
import { DialogProvider } from '../shared-ui/dialogs'
import { dropDrafts } from '../shared-ui/drafts'

afterEach(() => { cleanup(); dropDrafts() })

const tool = (name: string) => ({ name, description: `${name} things`, inputSchema: { type: 'object' } })
const servers: ExternalServer[] = [
  { id: 'a', name: 'Notes', url: 'https://a.example/mcp', tools: [tool('read'), tool('send')] },
  { id: 'b', name: 'Other', url: 'https://b.example/mcp', tools: [tool('read')] },
] as ExternalServer[]

const show = (props: Partial<Parameters<typeof ToolServers>[0]> = {}) => {
  const onChange = vi.fn()
  render(<DialogProvider><ToolServers servers={servers} available busy={false} onChange={onChange} {...props} /></DialogProvider>)
  return onChange
}

describe('ToolServers', () => {
  it('ticking "run without asking" allows that tool of that server and no other', () => {
    const onChange = show()
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Only reads: run without asking' })[0]!)
    const next = onChange.mock.calls[0]![0] as ExternalServer[]
    expect(next.map((s) => s.tools.map((t) => !!t.auto))).toEqual([[true, false], [false]])
  })

  it('removes a server only after a yes', async () => {
    const onChange = show()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Notes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Notes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([servers[1]]))
  })

  it('says why a server was not added and adds nothing', async () => {
    const onChange = show({ fetchImpl: async () => (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch })
    fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://c.example/mcp' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add server' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach that server')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('says that the command line connection cannot use them', () => {
    show({ available: false })
    expect(screen.getByRole('note').textContent).toContain('cannot use these tools')
  })
})
