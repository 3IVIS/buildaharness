import { t as say } from '../messages/write'
import type { ChangeSummary } from '@buildaharness/aielia'
import { EditableText } from '../shared-ui/EditableText'
import { Hint } from '../shared-ui/Hint'
import { describeVersionChange as describeChange } from '@buildaharness/runtime'
import { ICON_PATHS, Icon, IconButton } from '../shared-ui/icons'
import { formatWhen } from '../shared-ui/dates'

export interface VersionRow {
  index: number
  kind: 'published' | 'checkpoint'
  label?: string
  at: string
  change: ChangeSummary
}

interface Props {
  versions: VersionRow[]
  working: ChangeSummary | undefined
  busy: boolean
  onSave(): void
  onView(index: number): void
  onCompare(index: number): void
  onRestore(index: number): void
  onRename(index: number, label: string): unknown
  /** The article shown, to keep a name being typed apart from another article's. */
  articleId?: string
}

export { describeChange }

export function HistoryPanel({ articleId, versions, working, busy, onSave, onView, onCompare, onRestore, onRename }: Props): React.JSX.Element {
  return (
    <>
      <h2 className="write__panehead">{say('history')}</h2>
      <ul className="write__legend" aria-label={say('whatTheIconsDo')}>
        <li aria-hidden="true">{say('icons')}</li>
        <li><Icon d={ICON_PATHS.view} />{' '}{say('viewTheText')}</li>
        <li><Icon d={ICON_PATHS.compare} />{' '}{say('compareWithNow')}</li>
        <li><Icon d={ICON_PATHS.restore} />{' '}{say('restore')}</li>
      </ul>
      <div className="write__working">
        <div>
          <strong>{say('now')}</strong>
          <div className="write__hchange">{working && !working.first ? say('sinceTheLastVersion', { value: describeChange(working) }) : say('nothingSavedYet')}</div>
        </div>
        <button type="button" onClick={onSave} disabled={busy}><Icon d={ICON_PATHS.save} />{' '}{say('saveVersion')}</button>
      </div>
      <ul className="write__history">
        {versions.map((v) => (
          <li key={v.index}>
            <span className="write__hkind" title={v.kind === 'published' ? say('publishedFrozen') : say('saved')}><Icon d={v.kind === 'published' ? ICON_PATHS.published : ICON_PATHS.saved} /></span>
            <div className="write__hmain">
              <div className="write__hline">
                <time dateTime={v.at}>{formatWhen(v.at)}</time>
                {v.kind === 'published' && <span className="write__badge">{say('published')}</span>}
                <span className="write__hchange">{describeChange(v.change)}</span>
              </div>
              {v.label && <div className="write__hname"><EditableText draftKey={articleId ? `write:${articleId}:version:${v.index}` : undefined} label={say('versionName')} value={v.label} onSave={(t) => onRename(v.index, t)} /></div>}
            </div>
            <div className="write__hactions">
              <IconButton label={say('view')} icon="view" onClick={() => onView(v.index)} />
              <IconButton label={say('compareWithNow')} icon="compare" onClick={() => onCompare(v.index)} />
              <IconButton label={say('restore')} icon="restore" onClick={() => onRestore(v.index)} />
            </div>
          </li>
        ))}
      </ul>
      {versions.length === 0 && <p className="write__muted">{say('noSavedVersionsYet')}<Hint text={say('aVersionIsSavedBefore')} /></p>}
    </>
  )
}
