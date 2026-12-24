import { useEffect, useState } from 'react'
import { RECIPIENT_KINDS, VOICE_FIELDS, editVoice, emptyVoiceProfile, loadVoiceProfile, saveVoiceProfile, type DerivedVoice, type RecipientKind, type VoiceField, type VoiceProfile } from '@buildaharness/runtime/mail'
import { localStorageSettings } from './email-settings-store'

const KIND_LABEL: Record<RecipientKind, string> = { colleague: 'To colleagues', customer: 'To customers', stranger: 'To people you do not know' }
const FIELD_LABEL: Record<VoiceField, string> = { voice: 'How you write', greeting: 'Greeting', signoff: 'Sign-off' }

interface Props {
  accountId: string
  /** Reads the sent mail and fills what is empty (one AI call). Absent where no AI is connected. */
  onLearn?: (profile: VoiceProfile) => Promise<DerivedVoice>
}

/** The writing style drafts follow: shown as it is kept, and every field can be changed or cleared. */
export function VoiceSettings({ accountId, onLearn }: Props): React.JSX.Element {
  const [store] = useState(localStorageSettings)
  const [profile, setProfile] = useState<VoiceProfile>(emptyVoiceProfile)
  const [version, setVersion] = useState(0) // a new one redraws the fields with what is now kept
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string>()
  useEffect(() => {
    let alive = true
    void loadVoiceProfile(store, accountId).then((p) => { if (alive) { setProfile(p); setVersion((v) => v + 1) } })
    return () => { alive = false }
  }, [store, accountId])
  const keep = (next: VoiceProfile): void => { setProfile(next); void saveVoiceProfile(store, accountId, next) }
  const learn = async (): Promise<void> => {
    if (!onLearn) return
    setBusy(true)
    setNote(undefined)
    try {
      const r = await onLearn(await loadVoiceProfile(store, accountId))
      if (r.status === 'derived') { keep(r.profile); setVersion((v) => v + 1) }
      setNote(r.status !== 'derived' ? r.reason ?? 'Nothing could be learned.' : r.filled.length ? 'Filled from your sent mail. Change anything that is not right.' : 'Nothing new to add.')
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }
  return (
    <div className="voice-settings">
      <p className="voice-settings__note">Reply drafts follow this. What you write here is never changed by Aielia.</p>
      {RECIPIENT_KINDS.map((kind) => (
        <fieldset key={`${kind}:${version}`}>
          <legend>{KIND_LABEL[kind]}</legend>
          {VOICE_FIELDS.map((f) => (
            <label key={f}>{FIELD_LABEL[f]}
              <input aria-label={`${FIELD_LABEL[f]}, ${KIND_LABEL[kind].toLowerCase()}`} defaultValue={profile[kind][f]} onBlur={(e) => { if (e.target.value.trim() !== profile[kind][f]) keep(editVoice(profile, kind, f, e.target.value)) }} />
            </label>
          ))}
        </fieldset>
      ))}
      {onLearn && <button type="button" disabled={busy} onClick={() => void learn()}>{busy ? 'Reading your sent mail…' : 'Learn from my sent mail'}</button>}
      {note && <p role="status">{note}</p>}
    </div>
  )
}
