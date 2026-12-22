import { useEffect, useState } from 'react'
import { ConnectionSettings } from '../write/ConnectionSettings'
import type { WriteConnection as Connection } from '../write/write-config'

export interface ConnectionSpendSettingsProps {
  connection: Connection
  onSaveConnection: (c: Connection) => void
  onForgetConnection?: () => void
  /** The most this app may spend, in US dollars; nothing is no limit. */
  capUsd: number | undefined
  onCap: (usd: number | undefined) => void
}

/** How a screen reaches a model and how much it may spend: Write's connection fields and a spending cap. Needs a DialogProvider (the shell has one). */
export function ConnectionSpendSettings(p: ConnectionSpendSettingsProps): React.JSX.Element {
  const [cap, setCap] = useState('')
  useEffect(() => setCap(p.capUsd === undefined ? '' : String(p.capUsd)), [p.capUsd])
  function save(): void {
    const text = cap.trim()
    const n = Number(text)
    if (text === '') p.onCap(undefined)
    // A mistyped amount keeps the cap there was: it must not silently lift the limit.
    else if (Number.isFinite(n) && n > 0) p.onCap(n)
    else setCap(p.capUsd === undefined ? '' : String(p.capUsd))
  }
  return (
    <>
      <ConnectionSettings value={p.connection} onSave={p.onSaveConnection} onForget={p.onForgetConnection} showWeb={false} />
      <label className="write__form">Spending cap (US dollars)
        <input aria-label="Spending cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} onBlur={save} />
      </label>
    </>
  )
}
