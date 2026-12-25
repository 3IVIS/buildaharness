import type { ChangeSummary } from '@buildaharness/aielia'
import { EditableText } from '../shared-ui/EditableText'
import { Hint } from '../components/Hint'
import { describeVersionChange as describeChange } from '@buildaharness/runtime'
import { ICON_PATHS, Icon, IconButton } from '../shared-ui/icons'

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
      <h2 className="write__panehead">History</h2>
      <ul className="write__legend" aria-label="What the icons do">
        <li aria-hidden="true">Icons:</li>
        <li><Icon d={ICON_PATHS.view} /> View the text</li>
        <li><Icon d={ICON_PATHS.compare} /> Compare with now</li>
        <li><Icon d={ICON_PATHS.restore} /> Restore</li>
      </ul>
      <div className="write__working">
        <div>
          <strong>Now</strong>
          <div className="write__hchange">{working && !working.first ? `${describeChange(working)} since the last version` : 'Nothing saved yet'}</div>
        </div>
        <button type="button" onClick={onSave} disabled={busy}><Icon d={ICON_PATHS.save} /> Save version</button>
      </div>
      <ul className="write__history">
        {versions.map((v) => (
          <li key={v.index}>
            <span className="write__hkind" title={v.kind === 'published' ? 'Published (frozen)' : 'Saved'}><Icon d={v.kind === 'published' ? ICON_PATHS.published : ICON_PATHS.saved} /></span>
            <div className="write__hmain">
              <div className="write__hline">
                <time dateTime={v.at}>{new Date(v.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
                {v.kind === 'published' && <span className="write__badge">published</span>}
                <span className="write__hchange">{describeChange(v.change)}</span>
              </div>
              {v.label && <div className="write__hname"><EditableText draftKey={articleId ? `write:${articleId}:version:${v.index}` : undefined} label="Version name" value={v.label} onSave={(t) => onRename(v.index, t)} /></div>}
            </div>
            <div className="write__hactions">
              <IconButton label="View" icon="view" onClick={() => onView(v.index)} />
              <IconButton label="Compare with now" icon="compare" onClick={() => onCompare(v.index)} />
              <IconButton label="Restore" icon="restore" onClick={() => onRestore(v.index)} />
            </div>
          </li>
        ))}
      </ul>
      {versions.length === 0 && <p className="write__muted">No saved versions yet.<Hint text="A version is saved before a large change or a suggestion you accept, and when you press Save version." /></p>}
    </>
  )
}
