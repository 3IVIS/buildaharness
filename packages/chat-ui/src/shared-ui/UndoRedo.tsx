import { t } from '../messages/shared-more'
import { IconButton } from './icons'
import './undo-redo.css'

/** Undo and Redo as one pair that never splits over two lines. A way that is left out has no button. */
export function UndoRedo({ onUndo, onRedo, undoLabel = t('undoWord'), disabled, undoRef, redoRef }: { onUndo?: () => void; onRedo?: () => void; undoLabel?: string; disabled?: boolean; undoRef?: React.Ref<HTMLButtonElement>; redoRef?: React.Ref<HTMLButtonElement> }): React.JSX.Element | null {
  if (!onUndo && !onRedo) return null
  return (
    <span className="undo-redo">
      {onUndo && <IconButton ref={undoRef} label={undoLabel} icon="restore" onClick={onUndo} disabled={disabled} />}
      {onRedo && <IconButton ref={redoRef} label={t('redo')} icon="redo" onClick={onRedo} disabled={disabled} />}
    </span>
  )
}
