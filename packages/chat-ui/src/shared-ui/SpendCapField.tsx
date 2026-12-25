import { useState } from 'react'
import { readSpendCap } from '@buildaharness/runtime'
import { useLeaveField } from './drafts'
import { StaleDraft } from './StaleDraft'

const capOf = (typed: string): number | undefined => { const read = readSpendCap(typed); return read.ok ? read.capUsd : undefined }

export interface SpendCapFieldProps {
  label: React.ReactNode
  /** Names the screen whose cap this is, for what is typed and not yet saved. */
  app: string
  /** The most this app may spend, in US dollars; nothing is no limit. */
  capUsd: number | undefined
  onCap: (usd: number | undefined) => unknown
  /** False while the cap is still being read. */
  ready?: boolean
  className?: string
}

/** The spending-cap field. A mistyped amount keeps the cap there was (it must not silently lift the limit), and says so. */
export function SpendCapField(p: SpendCapFieldProps): React.JSX.Element {
  const saved = p.capUsd === undefined ? '' : String(p.capUsd)
  const cap = useLeaveField(`${p.app}:spend-cap`, saved, (typed) => p.onCap(capOf(typed)), {
    ready: p.ready !== false,
    normalize: (typed) => (readSpendCap(typed).ok ? typed : undefined),
  })
  const [refused, setRefused] = useState(false)
  return (
    <>
      <label className={p.className}>{p.label}
        <input aria-label="Spending cap" inputMode="decimal" value={cap.text} onChange={(e) => { setRefused(false); cap.set(e.target.value) }} onBlur={() => { setRefused(!readSpendCap(cap.text).ok); cap.commit() }} />
      </label>
      {refused && <p className="write__warn" role="alert">That is not an amount, so the cap was not changed. Type a number above 0, like 5 or 0.50, or leave it empty for no limit.</p>}
      {cap.stale && <StaleDraft saved={saved || 'no limit'} focused typed={cap.text} onKeepMine={cap.keepMine} onUseSaved={cap.revert} />}
    </>
  )
}
