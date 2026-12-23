import type { AttachedFile } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'

/** The files of a message as name chips; with `onRemove` (before sending) each can be taken off. */
export function AttachmentChips({ files, onRemove }: { files: readonly AttachedFile[]; onRemove?: (index: number) => void }): React.JSX.Element | null {
  if (files.length === 0) return null
  return (
    <ul className="app__files" aria-label="Attached files">
      {files.map((f, i) => (
        <li key={`${i}-${f.name}`} title={`${f.text.length.toLocaleString('en-US')} characters`}>
          <span>{f.name}</span>
          {onRemove && <IconButton label={`Remove ${f.name}`} icon="close" onClick={() => onRemove(i)} />}
        </li>
      ))}
    </ul>
  )
}
