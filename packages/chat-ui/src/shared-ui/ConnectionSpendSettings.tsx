import { readSpendCap } from '@buildaharness/runtime'
import { ConnectionSettings } from '../write/ConnectionSettings'
import { useLeaveField } from './drafts'
import { StaleDraft } from './StaleDraft'
import type { WriteConnection as Connection } from '../write/write-config'

export interface ConnectionSpendSettingsProps {
  /** Left out where the host has its own connection (the desktop app): only the cap is shown. */
  connection?: Connection
  onSaveConnection?: (c: Connection) => void
  onForgetConnection?: () => void
  /** Names the screen whose cap this is, for what is typed and not yet saved. */
  app: string
  /** The most this app may spend, in US dollars; nothing is no limit. */
  capUsd: number | undefined
  onCap: (usd: number | undefined) => unknown
  /** False while the cap is still being read. */
  ready?: boolean
}

const capOf = (typed: string): number | undefined => { const read = readSpendCap(typed); return read.ok ? read.capUsd : undefined }

/** How a screen reaches a model and how much it may spend: Write's connection fields and a spending cap. Needs a DialogProvider (the shell has one). */
export function ConnectionSpendSettings(p: ConnectionSpendSettingsProps): React.JSX.Element {
  const saved = p.capUsd === undefined ? '' : String(p.capUsd)
  // A mistyped amount keeps the cap there was: it must not silently lift the limit.
  const cap = useLeaveField(`${p.app}:spend-cap`, saved, (typed) => p.onCap(capOf(typed)), {
    ready: p.ready !== false,
    normalize: (typed) => (readSpendCap(typed).ok ? typed : undefined),
  })
  return (
    <>
      {p.connection && p.onSaveConnection && <ConnectionSettings value={p.connection} onSave={p.onSaveConnection} onForget={p.onForgetConnection} showWeb={false} />}
      <label className="write__form">Spending cap (US dollars)
        <input aria-label="Spending cap" inputMode="decimal" value={cap.text} onChange={(e) => cap.set(e.target.value)} onBlur={cap.commit} />
      </label>
      {cap.stale && <StaleDraft saved={saved || 'no limit'} focused typed={cap.text} onKeepMine={cap.keepMine} onUseSaved={cap.revert} />}
    </>
  )
}
