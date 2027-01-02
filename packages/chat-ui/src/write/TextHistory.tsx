import { t as say } from '../messages/write'
import { revisionsOfText, type SelectionRange, type VersionText } from '@buildaharness/aielia'
import { formatWhen } from '../shared-ui/dates'

interface Props {
  markdown: string
  selection: SelectionRange | null
  versions: readonly VersionText[]
}

const UNIT_WORD = { sentence: 'unitSentence', paragraph: 'unitParagraph', section: 'unitSection', article: 'unitArticle' } as const

const clip = (t: string, n = 400): string => (t.length > n ? `${t.slice(0, n)}…` : t)

/** How the selected sentence, paragraph or section read in each saved version, newest first; a version where it did not change is not repeated. */
export function TextHistory({ markdown, selection, versions }: Props): React.JSX.Element {
  const r = selection ? revisionsOfText(markdown, selection, versions) : undefined
  if (!r) return <p className="write__muted">{say('clickInTheTextOr2')}</p>
  const [, ...before] = r.revisions
  const unit = say(UNIT_WORD[r.unit])
  const worded = before.filter((v) => v.text !== undefined).length
  return (
    <>
      <p className="write__muted">{before.length === 0 ? say('thisHasNotChangedIn', { unit }) : worded === 0 ? say('thisIsNewItIs', { unit }) : say('earlierWordings', { count: worded, unit })}</p>
      <ul className="write__rows write__revisions">
        {before.map((v, i) => (
          <li key={v.index}>
            <div className="write__rowmain">
              <div className="write__hline"><strong>{v.label ?? (v.kind === 'published' ? say('published2') : say('saved'))}</strong><time dateTime={v.at}>{v.at ? formatWhen(v.at) : ''}</time></div>
              <div className="write__revtext">{v.text === undefined ? <span className="write__muted">{say('thisWasNotPresentIn', { unit })}{i === before.length - 1 ? ` ${say('orEarlier')}` : ''}.</span> : clip(v.text)}</div>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
