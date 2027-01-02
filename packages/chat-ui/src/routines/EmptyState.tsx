import { t } from '../messages/routines'
import { useDraft } from '../shared-ui/drafts'
import { ROUTINE_STARTERS, type RoutineStarter } from '@buildaharness/aielia'

/** The empty screen: say what should happen, or begin from a starter. */
export function EmptyState({ desktop, onSay, onStarter, onNew }: { desktop: boolean; /** Absent where there is no chat. */ onSay?: (message: string) => void; onStarter: (starter: RoutineStarter) => void; onNew: () => void }): React.JSX.Element {
  const { value: text, set: setText, clear } = useDraft('routines:empty', '')
  return (
    <div className="plan-empty">
      <h2>{t('noRoutineYet')}</h2>
      <p className="write__muted">{t('aRoutineIsAFixed')}{' '}{desktop ? 'on this computer' : 'in this browser'}.</p>
      {onSay && (
        <form className="write__form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSay(text.trim()); clear() } }}>
          <label>{t('whatShouldHappenAndWhen')}<textarea rows={3} value={text} placeholder={t('everyMondayAt9Tell')} onChange={(e) => setText(e.target.value)} /></label>
          <button type="submit" className="plan-primary" disabled={!text.trim()}>{t('draftIt')}</button>
        </form>
      )}
      <Starters onStarter={onStarter} />
      <button type="button" className="write__link" onClick={onNew}>{t('newRoutine')}</button>
    </div>
  )
}

export function Starters({ onStarter }: { onStarter: (starter: RoutineStarter) => void }): React.JSX.Element {
  return (
    <ul className="routine-starters" aria-label={t('startingPoints')}>
      {ROUTINE_STARTERS.map((s) => (
        <li key={s.id}>
          <button type="button" onClick={() => onStarter(s)}><strong>{s.name}</strong><span>{s.about}</span></button>
        </li>
      ))}
    </ul>
  )
}
