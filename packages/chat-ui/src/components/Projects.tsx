import { useRef, useState } from 'react'
import type { AttachedFile } from '@buildaharness/aielia'
import { AttachmentChips } from './Attachments'
import { attachFiles } from '../attach-files'
import { fitProjectFile, type Project } from '../projects'
import { IconButton } from '../shared-ui/icons'

/** Above the list of chats: which project is shown, and the way to make or change one. */
export function ProjectPicker({ projects, value, onPick, onNew, onEdit }: { projects: readonly Project[]; value: string; onPick: (id: string) => void; onNew: () => void; onEdit: () => void }): React.JSX.Element {
  return (
    <div className="chat-list__projects">
      <select aria-label="Project" value={value} onChange={(e) => (e.target.value === '+' ? onNew() : onPick(e.target.value))}>
        <option value="">All chats</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        <option value="+">New project…</option>
      </select>
      {value && <IconButton label="Edit this project" icon="rename" onClick={onEdit} />}
    </div>
  )
}

/** A project's name, instructions and files. */
export function ProjectEditor({ project, onSave, onDelete, onCancel }: { project: Project; onSave: (project: Project) => void; onDelete?: () => void; onCancel: () => void }): React.JSX.Element {
  const [name, setName] = useState(project.name)
  const [instructions, setInstructions] = useState(project.instructions)
  const [files, setFiles] = useState<AttachedFile[]>(project.files)
  const [notes, setNotes] = useState<string[]>([])
  const picker = useRef<HTMLInputElement>(null)

  async function add(picked: readonly File[]): Promise<void> {
    const { added, problems } = await attachFiles(picked, [])
    const kept = [...files]
    for (const file of added) {
      const fitted = fitProjectFile(file, kept)
      if (!fitted) { problems.push(`${file.name} was left out: the project's files are full.`); continue }
      kept.push(fitted.file)
      if (fitted.cut) problems.push(`Only the first part of ${file.name} was kept: the project's files are full.`)
    }
    setFiles(kept)
    setNotes(problems)
  }

  return (
    <form className="project-editor" aria-label="Project" onSubmit={(e) => { e.preventDefault(); onSave({ ...project, name, instructions, files }) }}>
      <h2 className="write__panehead">{onDelete ? 'Project' : 'New project'}</h2>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
      <label>Instructions for its chats<textarea rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
      <AttachmentChips files={files} onRemove={(i) => setFiles((prev) => prev.filter((_, at) => at !== i))} />
      {notes.length > 0 && <p className="write__muted" role="status">{notes.join(' ')}</p>}
      <input ref={picker} type="file" multiple hidden aria-label="Files of the project" onChange={(e) => { void add(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      <button type="button" onClick={() => picker.current?.click()}>Add files</button>
      <div className="project-editor__actions">
        <button type="submit">Save</button>
        <button type="button" className="write__link" onClick={onCancel}>Cancel</button>
        {onDelete && <IconButton label="Delete this project" icon="close" onClick={onDelete} />}
      </div>
    </form>
  )
}
