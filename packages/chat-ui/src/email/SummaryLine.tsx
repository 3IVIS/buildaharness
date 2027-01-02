import { t } from '../messages/email'
import { useState } from 'react'

/** "What is this about?" for the open conversation, asked for with a click (it spends a model call), and kept while the screen is open. */
export function SummaryLine({ at, kept, run }: { /** Changes when the conversation gets a new message, so an old line is not shown for it. */ at: string; kept: Map<string, string>; run: () => Promise<{ ok: true; line: string } | { ok: false; reason: string }> }): React.JSX.Element {
  const [state, setState] = useState<{ at: string; busy?: boolean; problem?: string }>({ at })
  const [, draw] = useState(0)
  const here = state.at === at ? state : { at }
  const line = kept.get(at)
  const ask = async (): Promise<void> => {
    setState({ at, busy: true })
    try {
      const r = await run()
      if (r.ok) { kept.set(at, r.line); draw((n) => n + 1) }
      setState((s) => (s.at === at ? { at, ...(r.ok ? {} : { problem: r.reason }) } : s))
    } catch (e) { setState((s) => (s.at === at ? { at, problem: e instanceof Error ? e.message : String(e) } : s)) }
  }
  if (line) return <p className="email-summary" role="note"><strong>{t('summary')}</strong> {line}</p>
  return (
    <p className="email-summary">
      {here.problem && <span role="alert">{here.problem} </span>}
      <button type="button" disabled={here.busy} onClick={() => void ask()}>{here.busy ? t('summarising') : t('summariseInOneLine')}</button>
    </p>
  )
}
