import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import type { ExternalServer } from '@buildaharness/aielia'
import { ToolServers } from './ToolServers'
import { DialogProvider } from '../shared-ui/dialogs'
import { dropDrafts } from '../shared-ui/drafts'

afterEach(() => { cleanup(); dropDrafts(); vi.restoreAllMocks() })

const server = (id: string, name: string): ExternalServer => ({ id, name, url: `https://${id}.example/mcp`, token: 'sekret', tools: [] })

describe('ToolServers', () => {
  it('does not bring back a server removed while another one was being read again', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    const answer = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { id?: number; method: string }
      await held
      if (body.id === undefined) return new Response(null, { status: 202 })
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: body.method === 'tools/list' ? { tools: [] } : {} }), { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const changed = vi.fn()
    function Host(): React.JSX.Element {
      const [servers, setServers] = useState([server('a', 'Alpha'), server('b', 'Beta')])
      return <ToolServers servers={servers} available busy={false} fetchImpl={async () => answer} onChange={(next) => { changed(next); setServers(next) }} />
    }
    render(<DialogProvider><Host /></DialogProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Read the tools of Alpha again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Beta' }))
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' })) })
    expect(screen.queryByText('Beta')).toBeNull()
    release()
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
    expect((changed.mock.calls[1]![0] as ExternalServer[]).map((s) => s.name)).toEqual(['Alpha'])
  })
})
