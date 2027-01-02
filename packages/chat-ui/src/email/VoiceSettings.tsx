import { t } from '../messages/email'
import { useEffect, useState } from 'react'
import { RECIPIENT_KINDS, VOICE_FIELDS, editVoice, emptyVoiceProfile, loadVoiceProfile, saveVoiceProfile, type DerivedVoice, type RecipientKind, type VoiceField, type VoiceProfile } from '@buildaharness/runtime/mail'
import { localStorageSettings } from './email-settings-store'
import { getKept, setKept, useKept } from './kept'

const KIND_LABEL: Record<RecipientKind, string> = { get colleague() { return t('toColleagues') }, get customer() { return t('toCustomers') }, get stranger() { return t('toStrangers') } }
const FIELD_LABEL: Record<VoiceField, string> = { get voice() { return t('howYouWrite') }, get greeting() { return t('greeting') }, get signoff() { return t('signOff') } }

interface Props {
  accountId: string
  /** Reads the sent mail and fills what is empty (one AI call). Absent where no AI is connected. */
  onLearn?: (profile: VoiceProfile) => Promise<DerivedVoice>
}

type Store = ReturnType<typeof localStorageSettings>
/** One write at a time per account: each starts from what the last one stored, so two places showing the profile never undo each other. */
const writing = new Map<string, Promise<unknown>>()
function change(store: Store, accountId: string, edit: (now: VoiceProfile) => VoiceProfile): Promise<VoiceProfile> {
  const next = (writing.get(accountId) ?? Promise.resolve()).then(async () => {
    const out = edit(await loadVoiceProfile(store, accountId))
    await saveVoiceProfile(store, accountId, out)
    return out
  })
  writing.set(accountId, next.catch(() => undefined))
  return next
}

/** The writing style drafts follow: shown as it is kept, and every field can be changed or cleared. */
export function VoiceSettings({ accountId, onLearn }: Props): React.JSX.Element {
  const [store] = useState(localStorageSettings)
  const [profile, setProfile] = useState<VoiceProfile>(emptyVoiceProfile)
  const [version, setVersion] = useState(0) // a new one redraws the fields with what is now kept
  // Reading the sent mail goes on when this is closed, and says how it went when it is opened again.
  const at = `voice:${accountId}`
  const [busy, setBusy] = useKept<boolean>(at, 'busy', () => false)
  const [note, setNote] = useKept<string | undefined>(at, 'note', () => undefined)
  const [learned] = useKept<number>(at, 'learned', () => 0)
  useEffect(() => {
    let alive = true
    void loadVoiceProfile(store, accountId).then((p) => { if (alive) { setProfile(p); setVersion((v) => v + 1) } })
    return () => { alive = false }
  }, [store, accountId, learned])
  const learn = async (): Promise<void> => {
    if (!onLearn || getKept(at, 'busy', () => false)) return
    setBusy(true)
    setNote(undefined)
    try {
      const r = await onLearn(await loadVoiceProfile(store, accountId))
      if (r.status === 'derived') {
        // Only what was filled, and only where the field is still empty: what was typed while the mail was read stays.
        await change(store, accountId, (now) => r.filled.reduce((out, path) => {
          const [kind, field] = path.split('.') as [RecipientKind, VoiceField]
          return out[kind][field].trim() ? out : { ...out, [kind]: { ...out[kind], [field]: r.profile[kind][field] } }
        }, { ...now, ...(r.profile.derivedAt ? { derivedAt: r.profile.derivedAt } : {}) }))
        setKept(at, 'learned', (n: number) => n + 1, () => 0)
      }
      setNote(r.status !== 'derived' ? r.reason ?? t('nothingCouldBeLearned') : r.filled.length ? t('filledFromYourSentMail') : t('nothingNewToAdd'))
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }
  return (
    <div className="voice-settings">
      <p className="voice-settings__note">{t('replyDraftsFollowThisWhat')}</p>
      {RECIPIENT_KINDS.map((kind) => (
        <fieldset key={`${kind}:${version}`}>
          <legend>{KIND_LABEL[kind]}</legend>
          {VOICE_FIELDS.map((f) => (
            <label key={f}>{FIELD_LABEL[f]}
              {/* Saved as it is typed: this can be taken off the screen without the field ever being left. */}
              <input aria-label={`${FIELD_LABEL[f]}, ${KIND_LABEL[kind].toLowerCase()}`} defaultValue={profile[kind][f]} onChange={(e) => { const value = e.target.value; void change(store, accountId, (now) => editVoice(now, kind, f, value)) }} />
            </label>
          ))}
        </fieldset>
      ))}
      {onLearn && <button type="button" disabled={busy} onClick={() => void learn()}>{busy ? t('readingYourSentMail') : t('learnFromMySentMail')}</button>}
      {note && <p role="status">{note}</p>}
    </div>
  )
}
