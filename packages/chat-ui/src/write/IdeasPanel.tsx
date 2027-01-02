import { t } from '../messages/write'
import { useEffect } from 'react'
import { mergeText } from '@buildaharness/runtime'
import { useLeaveField } from '../shared-ui/drafts'
import { StaleDraft } from '../shared-ui/StaleDraft'
import type { ArticleMeta } from '@buildaharness/aielia'

interface Props {
  meta: ArticleMeta
  /** Returns the save's promise. */
  onSave(text: string): unknown
}

/** What a scratchpad starts with in an article that kept a list of ideas before: the ideas still waiting, one under the other. */
export const scratchpadOf = (meta: ArticleMeta): string => meta.scratchpad ?? (meta.ideas ?? []).filter((i) => i.state === 'open').map((i) => i.text).join('\n\n')

/**
 * Ideas: a scratchpad. Click and write; nothing else to fill in. It is saved as you pause and kept with the article, and Aielia reads it
 * when it answers or proposes text.
 */
export function IdeasPanel(props: Props): React.JSX.Element {
  return <Scratchpad key={props.meta.id} {...props} />
}

function Scratchpad({ meta, onSave }: Props): React.JSX.Element {
  const saved = scratchpadOf(meta)
  // Kept as typed, whatever happens to this panel or page; a note added meanwhile (from the chat) is put together with it.
  const field = useLeaveField(`write:${meta.id}:ideas`, saved, onSave, { merge: mergeText })
  useEffect(() => {
    if (!field.held) return
    const timer = setTimeout(field.commit, 600)
    return () => clearTimeout(timer)
  }, [field.text, field.held, saved, field.commit])

  return (
    <>
      <h2 className="write__panehead">{t('ideas')}</h2>
      <textarea aria-label={t('scratchpad')} className="write__scratch" value={field.text} onChange={(e) => field.set(e.target.value)} onBlur={field.commit} placeholder={t('jotDownPointsFactsQuotes')} spellCheck />
      {field.stale && <StaleDraft saved={saved} focused typed={field.text} onKeepMine={field.keepMine} onUseSaved={field.revert} />}
    </>
  )
}
