import { useRef, useState } from 'react'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { useDraft } from '../shared-ui/drafts'
import type { AttachedFile } from '@buildaharness/aielia'
import { AttachmentChips } from './Attachments'
import { attachFiles } from '../attach-files'
import { fitProjectFile, type Project } from '../projects'
import { IconButton } from '../shared-ui/icons'
import { t } from '../messages/projects'

/** Above the list of chats: which project is shown, and the way to make or change one. */
export function ProjectPicker({ projects, value, onPick, onNew, onEdit }: { projects: readonly Project[]; value: string; onPick: (id: string) => void; onNew: () => void; onEdit: () => void }): React.JSX.Element {
  return (
    <div className="chat-list__projects">
      <select aria-label={t('project')} value={value} onChange={(e) => (e.target.value === '+' ? onNew() : onPick(e.target.value))}>
        <option value="">{t('allChats')}</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        <option value="+">{t('newProjectOption')}</option>
      </select>
      {value && <IconButton label={t('edit')} icon="rename" onClick={onEdit} />}
    </div>
  )
}

/** A project's name, instructions and files. */
export function ProjectEditor({ project, onSave, onDelete, onCancel }: { project: Project; onSave: (project: Project) => void; onDelete?: () => void; onCancel: () => void }): React.JSX.Element {
  // What is typed survives the panel or screen being left, until Save, Cancel or Delete. A new project has no id of its own yet.
  const key = `chat:project:${onDelete ? project.id : 'new'}`
  const { value: name, set: setName, clear: clearName, stale: nameChanged, held: nameHeld } = useDraft(`${key}:name`, project.name)
  const { value: instructions, set: setInstructions, clear: clearInstructions, stale: instructionsChanged, held: instructionsHeld } = useDraft(`${key}:instructions`, project.instructions)
  const { value: files, set: setFiles, clear: clearFiles, held: filesHeld } = useDraft<AttachedFile[]>(`${key}:files`, project.files, { memoryOnly: true })
  const done = (): void => { clearName(); clearInstructions(); clearFiles() }
  const [notes, setNotes] = useState<string[]>([])
  const picker = useRef<HTMLInputElement>(null)
  // Unlike Cancel, Back keeps what was typed.
  useBackCloses(true, onCancel, BACK_VIEW)

  async function add(picked: readonly File[]): Promise<void> {
    const { added, problems } = await attachFiles(picked, [])
    const kept = [...files]
    for (const file of added) {
      const fitted = fitProjectFile(file, kept)
      if (!fitted) { problems.push(t('leftOut', { name: file.name })); continue }
      kept.push(fitted.file)
      if (fitted.cut) problems.push(t('partKept', { name: file.name }))
    }
    setFiles(kept)
    setNotes(problems)
  }

  return (
    <form className="project-editor" aria-label={t('project')} onSubmit={(e) => { e.preventDefault(); done(); onSave({ ...project, name, instructions, files }) }}>
      <h2 className="write__panehead">{onDelete ? t('project') : t('newProject')}</h2>
      <label>{t('name')}<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
      <label>{t('instructions')}<textarea rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
      {(nameChanged || instructionsChanged) && <p className="write__muted" role="status">{t('changed')}</p>}
      <AttachmentChips files={files} onRemove={(i) => setFiles(files.filter((_, at) => at !== i))} />
      {notes.length > 0 && <p className="write__muted" role="status">{notes.join(' ')}</p>}
      <input ref={picker} type="file" multiple hidden aria-label={t('files')} onChange={(e) => { void add(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      <button type="button" onClick={() => picker.current?.click()}>{t('addFiles')}</button>
      {(nameHeld || instructionsHeld || filesHeld) && <p className="write__muted" role="status">{t('notSaved')}</p>}
      <div className="project-editor__actions">
        <button type="submit">{t('save')}</button>
        <button type="button" className="write__link" onClick={() => { done(); onCancel() }}>{t('cancel')}</button>
        {/* In words: a "×" beside Cancel reads as "close". */}
        {onDelete && <button type="button" className="write__link project-editor__delete" aria-label={t('deleteThis')} onClick={onDelete}>{t('deleteProject')}</button>}
      </div>
    </form>
  )
}
