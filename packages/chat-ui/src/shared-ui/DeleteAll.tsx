import { t } from '../messages/shared'
import { useDialogs } from './dialogs'

export interface DeleteAllProps {
  label: string
  /** What will be gone, put to the person before anything is. */
  question: string
  /** The button that agrees. */
  yes?: string
  onDeleteAll: () => void
  busy?: boolean
  className?: string
}

/** The one button that deletes what a screen keeps: it asks first, and does nothing without a yes. Needs a DialogProvider. */
export function DeleteAll({ label, question, yes = t('deleteEverything'), onDeleteAll, busy, className = 'write__dangerbtn' }: DeleteAllProps): React.JSX.Element {
  const dialogs = useDialogs()
  const ask = async (): Promise<void> => { if (await dialogs.confirm(question, { yes, danger: true })) onDeleteAll() }
  return <button type="button" className={className} disabled={busy} onClick={() => void ask()}>{label}</button>
}
