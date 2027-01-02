import { t } from '../messages/shared-more'
import { useEffect, useId, useRef, useState } from 'react'
import { useLeaveField } from './drafts'
import { StaleDraft } from './StaleDraft'

interface Props {
  value: string
  /** Returning the save's promise keeps what was typed until it is stored. */
  onSave: (value: string) => unknown
  /** What a screen reader calls it. */
  label: string
  /** Names what is edited (screen, item, field), so typed text survives the screen going away and a reload. */
  draftKey?: string
  /** Several lines: Enter saves, Shift+Enter starts a new line. */
  multiline?: boolean
  /** `click` (the default) edits on a click; `dblclick` leaves a single click for `onActivate`. */
  trigger?: 'click' | 'dblclick'
  onActivate?: () => void
  placeholder?: string
  className?: string
  /** Allow saving an empty value (to clear something). */
  allowEmpty?: boolean
}

/** Text that is edited where it stands: click it, type, press Enter (Escape puts it back). Leaving the box saves too. */
export function EditableText(props: Props): React.JSX.Element {
  const own = useId()
  return <Editable key={props.draftKey ?? own} {...props} draftKey={props.draftKey ?? `editable${own}`} memoryOnly={props.draftKey === undefined} />
}

function Editable({ value, onSave, label, draftKey, memoryOnly, multiline = false, trigger = 'click', onActivate, placeholder, className, allowEmpty = false }: Props & { draftKey: string; memoryOnly: boolean }): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const field = useLeaveField(draftKey, value, onSave, {
    memoryOnly,
    normalize: (typed) => (typed.trim() === value.trim() || (typed.trim() === '' && !allowEmpty) ? undefined : typed.trim()),
  })
  const box = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  useEffect(() => { if (editing) box.current?.focus() }, [editing])

  const finish = (save: boolean): void => {
    setEditing(false)
    if (save) field.commit()
    else field.revert()
  }

  if (editing) {
    const common = {
      'aria-label': label,
      value: field.text,
      className: `write__editing ${className ?? ''}`,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => field.set(e.target.value),
      onBlur: () => finish(true),
      onKeyDown: (e: React.KeyboardEvent) => {
        // Enter and Escape that only answer the input method's own list are not the box's.
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') { e.preventDefault(); finish(false) }
        else if (e.key === 'Enter' && !(multiline && e.shiftKey)) { e.preventDefault(); finish(true) }
      },
    }
    return (
      <>
        {multiline
          ? <textarea ref={(el) => { box.current = el }} rows={2} {...common} />
          : <input ref={(el) => { box.current = el }} {...common} />}
        {field.stale && <StaleDraft saved={value} focused typed={field.text} onUseSaved={field.revert} />}
      </>
    )
  }
  const show = value.trim() === '' ? (placeholder ?? '') : value
  const start = (): void => setEditing(true)
  return (
    <>
      <span
        role="button"
        tabIndex={0}
        aria-label={label}
        title={trigger === 'dblclick' ? t('doubleClickToEdit') : t('clickToEdit')}
        className={`write__editable ${value.trim() === '' ? 'is-empty' : ''} ${className ?? ''}`}
        onClick={trigger === 'click' ? start : onActivate}
        onDoubleClick={trigger === 'dblclick' ? start : undefined}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); start() } }}
      >
        {show}
      </span>
      {field.stale && <StaleDraft saved={value} typed={field.text} onKeepMine={field.keepMine} onUseSaved={field.revert} />}
      {field.failed && !field.stale && (
        <span className="write__reason" role="status">{t('notSaved', { text: field.text })}{' '}<button type="button" className="write__link" onClick={field.commit}>{t('tryAgain')}</button> <button type="button" className="write__link" onClick={field.revert}>{t('discard')}</button></span>
      )}
    </>
  )
}
