import { t } from '../messages/plan'
import { useDraft } from '../shared-ui/drafts'

/** The starting screen of an empty plan: the project in the person's words, drafted by Aielia. `other` is the way without it. */
export function StartPlan({ busy, onDescribe, other }: { busy: boolean; onDescribe: (text: string) => void; other: React.ReactNode }): React.JSX.Element {
  const { value: text, set: setText, clear } = useDraft('plan:start', '')
  const send = (): void => {
    if (busy || !text.trim()) return
    // Cleared first: a description that cannot be drafted (no key) is put back while onDescribe runs.
    clear()
    onDescribe(text.trim())
  }
  return (
    <form className="plan-start" onSubmit={(e) => { e.preventDefault(); send() }}>
      <label>
        <span className="plan-start__title">{t('describeYourProject')}</span>
        <textarea rows={4} value={text} placeholder={t('whatItIsWhenIt')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send() } }} />
      </label>
      <button type="submit" className="plan-primary" disabled={busy || !text.trim()}>{t('draftAPlan')}</button>
      {other}
    </form>
  )
}
