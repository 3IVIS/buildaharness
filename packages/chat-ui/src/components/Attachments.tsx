import type { AttachedFile, AttachedPicture } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'

/** The files of a message as name chips; with `onRemove` (before sending) each can be taken off. */
export function AttachmentChips({ files, pictures = [], onRemove, onRemovePicture }: { files: readonly AttachedFile[]; pictures?: readonly AttachedPicture[]; onRemove?: (index: number) => void; onRemovePicture?: (index: number) => void }): React.JSX.Element | null {
  if (files.length + pictures.length === 0) return null
  return (
    <ul className="app__files" aria-label="Attached files">
      {files.map((f, i) => (
        <li key={`${i}-${f.name}`} title={f.document ? `${f.document.chars.toLocaleString('en-US')} characters. Each question sends only the parts that match it.` : `${f.text.length.toLocaleString('en-US')} characters`}>
          <span>{f.name}{f.document && ' (long: only matching parts are sent)'}</span>
          {onRemove && <IconButton label={`Remove ${f.name}`} icon="close" onClick={() => onRemove(i)} />}
        </li>
      ))}
      {pictures.map((p, i) => (
        <li key={p.id} title="Picture">
          <span>Picture: {p.name}</span>
          {onRemovePicture && <IconButton label={`Remove ${p.name}`} icon="close" onClick={() => onRemovePicture(i)} />}
        </li>
      ))}
    </ul>
  )
}
