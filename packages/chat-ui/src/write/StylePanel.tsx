import { t } from '../messages/write'
import type { ArticleMeta, Brief } from '@buildaharness/aielia'
import { EditableText } from '../shared-ui/EditableText'

interface Props {
  meta: ArticleMeta
  /** There is text to read the style from. */
  hasText: boolean
  /** What the automatic reading of the text is doing: working, failed (with the reason), or not running. */
  reading?: { state: 'reading' | 'failed' | 'idle'; error?: string }
  busy: boolean
  onBrief(brief: Brief): unknown
  /** Reads the style from the text again, filling only what is empty. */
  onDerive(): void
}

const FIELDS: { key: keyof Brief; label: string; hint: string }[] = [
  { key: 'audience', get label() { return t('fieldAudience') }, get hint() { return t('fieldHintAudience') } },
  { key: 'purpose', get label() { return t('fieldPurpose') }, get hint() { return t('fieldHintPurpose') } },
  { key: 'tone', get label() { return t('fieldTone') }, get hint() { return t('fieldHintTone') } },
  { key: 'length', get label() { return t('fieldLength') }, get hint() { return t('fieldHintLength') } },
  { key: 'notes', get label() { return t('fieldNotes') }, get hint() { return t('fieldHintNotes') } },
]

/**
 * Style: the brief for this article (audience, purpose, tone, length, notes). It is drawn from the text as soon as there is about a page of it,
 * or the article is imported or pasted in; the writer edits any line, and Aielia is given it whenever it proposes text or answers about the article.
 */
export function StylePanel({ meta, hasText, reading = { state: 'idle' }, busy, onBrief, onDerive }: Props): React.JSX.Element {
  const brief = meta.brief ?? {}
  const empty = FIELDS.every((f) => !(brief[f.key] ?? '').trim())
  return (
    <>
      <h2 className="write__panehead">{t('style')}</h2>
      {empty && (
        <p className="write__muted">
          {!hasText ? t('thisFillsInByItself')
            : reading.state === 'reading' ? t('readingTheTextToFill')
            : reading.state === 'failed' ? reading.error?.includes('(HTTP 429)') ? t('notFilledBusy', { reason: reading.error }) : t('notFilled', { reason: reading.error ?? t('noAnswerGiven') })
            : t('notFilledInYetIt')}
        </p>
      )}
      <ul className="write__rows">
        {FIELDS.map((f) => (
          <li key={f.key}>
            <div className="write__rowmain">
              <div className="write__reason">{f.label}</div>
              <EditableText draftKey={`write:${meta.id}:brief:${f.key}`} label={f.label} value={brief[f.key] ?? ''} placeholder={f.hint} multiline allowEmpty onSave={(v) => onBrief({ ...brief, [f.key]: v })} />
            </div>
          </li>
        ))}
      </ul>
      {hasText && <button type="button" className="write__link" onClick={onDerive} disabled={busy}>{t('fillTheEmptyLinesFrom')}</button>}
    </>
  )
}
