import { useDraft } from '../shared-ui/drafts'
import { ROUTINE_STARTERS, type RoutineStarter } from '@buildaharness/aielia'

/** The empty screen: say what should happen, or begin from a starter. */
export function EmptyState({ desktop, onSay, onStarter, onNew }: { desktop: boolean; /** Absent where there is no chat. */ onSay?: (message: string) => void; onStarter: (starter: RoutineStarter) => void; onNew: () => void }): React.JSX.Element {
  const { value: text, set: setText, clear } = useDraft('routines:empty', '')
  return (
    <div className="plan-empty">
      <h2>No routine yet</h2>
      <p className="write__muted">A routine is a fixed list of steps with a schedule. It is kept {desktop ? 'on this computer' : 'in this browser'}.</p>
      {onSay && (
        <form className="write__form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSay(text.trim()); clear() } }}>
          <label>What should happen, and when?<textarea rows={3} value={text} placeholder="Every Monday at 9, tell me if the price on a page changed" onChange={(e) => setText(e.target.value)} /></label>
          <button type="submit" className="plan-primary" disabled={!text.trim()}>Draft it</button>
        </form>
      )}
      <Starters onStarter={onStarter} />
      <button type="button" className="write__link" onClick={onNew}>New routine</button>
    </div>
  )
}

export function Starters({ onStarter }: { onStarter: (starter: RoutineStarter) => void }): React.JSX.Element {
  return (
    <ul className="routine-starters" aria-label="Starting points">
      {ROUTINE_STARTERS.map((s) => (
        <li key={s.id}>
          <button type="button" onClick={() => onStarter(s)}><strong>{s.name}</strong><span>{s.about}</span></button>
        </li>
      ))}
    </ul>
  )
}
