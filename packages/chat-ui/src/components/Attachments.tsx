import type { AttachedFile, AttachedPicture } from '@buildaharness/aielia'
import { IconButton } from '../shared-ui/icons'
import { t } from '../messages/attachments'

/** The files of a message as name chips; with `onRemove` (before sending) each can be taken off. */
export function AttachmentChips({ files, pictures = [], onRemove, onRemovePicture }: { files: readonly AttachedFile[]; pictures?: readonly AttachedPicture[]; onRemove?: (index: number) => void; onRemovePicture?: (index: number) => void }): React.JSX.Element | null {
  if (files.length + pictures.length === 0) return null
  return (
    <ul className="app__files" aria-label={t('attached')}>
      {files.map((f, i) => (
        <li key={`${i}-${f.name}`} title={f.document ? t('longTitle', { count: f.document.chars }) : t('length', { count: f.text.length })}>
          <span>{f.name}{f.document && ` ${t('longNote')}`}</span>
          {onRemove && <IconButton label={t('remove', { name: f.name })} icon="close" onClick={() => onRemove(i)} />}
        </li>
      ))}
      {pictures.map((p, i) => (
        <li key={p.id} title={t('picture')}>
          <span>{t('pictureNamed', { name: p.name })}</span>
          {onRemovePicture && <IconButton label={t('remove', { name: p.name })} icon="close" onClick={() => onRemovePicture(i)} />}
        </li>
      ))}
    </ul>
  )
}
