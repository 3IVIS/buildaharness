import { useRef, useState } from 'react'
import type { ExternalServer } from '@buildaharness/aielia'
import { addServer, readServer } from '../tool-servers'
import { IconButton } from '../shared-ui/icons'
import { useDraft } from '../shared-ui/drafts'
import { useDialogs } from '../shared-ui/dialogs'

/** Settings: the outside tool servers (MCP). `onChange` keeps the new list and rebuilds the assistant with it. */
export function ToolServers({ servers, available, busy, fetchImpl, onChange }: { servers: readonly ExternalServer[]; /** False where the chosen model connection cannot take outside tools. */ available: boolean; busy: boolean; fetchImpl?: () => Promise<typeof fetch | undefined>; onChange: (servers: ExternalServer[]) => void }): React.JSX.Element {
  const { value: url, set: setUrl } = useDraft('chat:tool-server:url', '')
  const { value: name, set: setName } = useDraft('chat:tool-server:name', '')
  const { value: token, set: setToken } = useDraft('chat:tool-server:token', '', { memoryOnly: true })
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const dialogs = useDialogs()

  // A server takes a while to answer, and the list may be changed meanwhile: the answer is put into the list as it is then.
  const latest = useRef(servers)
  latest.current = servers

  async function reading(work: (f: typeof fetch | undefined) => Promise<(now: readonly ExternalServer[]) => ExternalServer[]>): Promise<void> {
    setWorking(true)
    setProblem(undefined)
    try {
      const change = await work(await fetchImpl?.())
      onChange(change(latest.current))
    } catch (error) {
      console.error('[tool server]', error)
      // A browser says only "Failed to fetch" for a server that does not let this page call it.
      setProblem(error instanceof TypeError ? 'Could not reach that server. In a browser it has to allow this page (CORS).' : error instanceof Error ? error.message : String(error))
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="settings__section tool-servers" aria-label="Tool servers">
      <h2>Tool servers (MCP)</h2>
      <p className="write__muted">
        Off until you add one. Aielia asks before each call and shows what would be sent. Only add servers you trust: what you approve goes to them.
      </p>
      {!available && <p role="note">The Claude command line connection cannot use these tools.</p>}
      {servers.map((server) => (
        <div key={server.id} className="tool-servers__server">
          <div className="tool-servers__head">
            <span><strong>{server.name}</strong> <small>{server.url}</small></span>
            <IconButton label={`Read the tools of ${server.name} again`} icon="refresh" disabled={busy || working} onClick={() => void reading(async (f) => { const next = await readServer(server, f); return (now) => now.map((s) => (s.id === server.id ? next : s)) })} />
            <IconButton label={`Remove ${server.name}`} icon="close" disabled={busy} onClick={() => void dialogs.confirm(`Remove the tool server “${server.name}”? Its address and token are forgotten.`, { yes: 'Remove', danger: true, title: 'Remove?' }).then((ok) => { if (ok) onChange(servers.filter((s) => s.id !== server.id)) })} />
          </div>
          {server.tools.length === 0 && <p className="write__muted">It offers no tools.</p>}
          <ul>
            {server.tools.map((tool) => (
              <li key={tool.name}>
                <details>
                  <summary>{tool.name}</summary>
                  <p className="tool-servers__about">{tool.description || 'No description.'}</p>
                  {tool.readOnlyHint && <p className="write__muted">The server says this tool only reads.</p>}
                </details>
                <label>
                  <input type="checkbox" checked={tool.auto === true} disabled={busy} onChange={(e) => onChange(servers.map((s) => (s.id !== server.id ? s : { ...s, tools: s.tools.map((t) => (t.name === tool.name ? { ...t, auto: e.target.checked } : t)) })))} />
                  Only reads: run without asking
                </label>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <form className="tool-servers__add" onSubmit={(e) => { e.preventDefault(); void reading(async (f) => { const added = await addServer({ name, url, token }, f); setUrl(''); setName(''); setToken(''); return (now) => [...now, added] }) }}>
        <label>Server address<input type="url" value={url} placeholder="https://…/mcp" onChange={(e) => { setUrl(e.target.value); setProblem(undefined) }} /></label>
        <label>Name (optional)<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Token (if it needs one)<input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></label>
        <button type="submit" disabled={busy || working || !url.trim()}>{working ? 'Reading…' : 'Add server'}</button>
      </form>
      {problem && <p role="alert">{problem}</p>}
    </section>
  )
}
