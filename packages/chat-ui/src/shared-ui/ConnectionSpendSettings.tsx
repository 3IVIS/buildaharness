import { ConnectionSettings } from '../write/ConnectionSettings'
import { SpendCapField } from './SpendCapField'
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

/** How a screen reaches a model and how much it may spend: Write's connection fields and a spending cap. Needs a DialogProvider (the shell has one). */
export function ConnectionSpendSettings(p: ConnectionSpendSettingsProps): React.JSX.Element {
  return (
    <>
      {p.connection && p.onSaveConnection && <ConnectionSettings value={p.connection} onSave={p.onSaveConnection} onForget={p.onForgetConnection} showWeb={false} />}
      <SpendCapField className="write__form" label="Spending cap (US dollars)" app={p.app} capUsd={p.capUsd} onCap={p.onCap} ready={p.ready} />
    </>
  )
}
