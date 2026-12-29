// "How do I get a key for this provider": the same names, links and steps Aielia shows a new user (one source: packages/aielia
// provider guides, now in the runtime), so the Studio and Aielia do not drift apart. A closed disclosure under the provider choice; nothing here asks for a key.
import { getProviderGuide, keyedBackend } from '@buildaharness/runtime/browser'

export function ProviderGuide({ backend }: { backend: string }) {
  const id = keyedBackend(backend)
  if (!id) return null
  const info = getProviderGuide(id)
  return (
    <details className="provider-guide">
      <summary>How to get your {info.name} key</summary>
      <p>{info.blurb}</p>
      <ol>{info.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      <p><a href={info.keyUrl} target="_blank" rel="noopener noreferrer">Open {info.keyUrlLabel}</a> (a new tab). The key starts with <code>{info.keyPrefix}</code>.</p>
      {info.safety && (
        <>
          <p><strong>{info.safety.title}</strong></p>
          <ol>{info.safety.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          <p><a href={info.safety.url} target="_blank" rel="noopener noreferrer">Open {info.safety.urlLabel}</a></p>
        </>
      )}
    </details>
  )
}
