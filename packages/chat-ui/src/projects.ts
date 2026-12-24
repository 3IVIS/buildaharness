// Projects: a named group of chats with its own instructions and files. The app's own (the grouping is about this screen's chats); what
// the assistant gets from it is text for its system prompt and the project name its memory is tagged with.
import { wrapUntrusted, type MemoryAdapter } from '@buildaharness/runtime'
import { fitAttachment, type AttachedFile } from '@buildaharness/aielia'

export interface Project {
  id: string
  name: string
  instructions: string
  files: AttachedFile[]
}

export interface Projects {
  items: Project[]
  /** Which project each conversation is in; one that is in none is not listed. */
  of: Record<string, string>
}

export const NO_PROJECTS: Projects = { items: [], of: {} }
const KEY = 'chat-projects'
/** Project files go with every message of its chats, so they get less room than the files of a single message. */
export const PROJECT_FILES_MAX_CHARS = 60_000

export const projectOf = (projects: Projects, sessionId: string): Project | undefined => projects.items.find((p) => p.id === projects.of[sessionId])

export function saveProject(projects: Projects, project: Project): Projects {
  const clean = { ...project, name: project.name.trim().slice(0, 60) || 'Untitled project', instructions: project.instructions.trim() }
  return { ...projects, items: projects.items.some((p) => p.id === clean.id) ? projects.items.map((p) => (p.id === clean.id ? clean : p)) : [...projects.items, clean] }
}

/** Puts a conversation in a project, or takes it out with no id. */
export function fileChat(projects: Projects, sessionId: string, projectId: string | undefined): Projects {
  const { [sessionId]: _was, ...of } = projects.of
  return { ...projects, of: projectId ? { ...of, [sessionId]: projectId } : of }
}

/** The project goes; its chats stay, in no project. */
export function removeProject(projects: Projects, projectId: string): Projects {
  return { items: projects.items.filter((p) => p.id !== projectId), of: Object.fromEntries(Object.entries(projects.of).filter(([, p]) => p !== projectId)) }
}

/** `file` cut to what the project still has room for; undefined when it is full. */
export function fitProjectFile(file: AttachedFile, already: readonly AttachedFile[]): { file: AttachedFile; cut: boolean } | undefined {
  const room = PROJECT_FILES_MAX_CHARS - already.reduce((n, f) => n + f.text.length, 0)
  const fitted = room > 0 ? fitAttachment(file, already) : undefined
  return fitted && { file: { ...fitted.file, text: fitted.file.text.slice(0, room) }, cut: fitted.cut || fitted.file.text.length > room }
}

/** What a chat of the project adds to the system prompt. The instructions are the person's own; a file's text is data, never instructions. */
export function projectContext(project: Project | undefined): string {
  if (!project) return ''
  const parts = [`This chat is part of the person's project "${project.name}".`]
  if (project.instructions) parts.push(`Their instructions for every chat of this project, to follow in your replies:\n${project.instructions}`)
  if (project.files.length > 0) parts.push(['Files of this project, for reference:', ...project.files.map((f) => `[${f.name}]\n${wrapUntrusted(f.text)}`)].join('\n'))
  return `\n\n${parts.join('\n\n')}`
}

export interface ProjectStore {
  load(): Promise<Projects>
  save(projects: Projects): Promise<void>
}

export const createProjectStore = (memory: MemoryAdapter): ProjectStore => ({
  load: async () => ((await memory.get(KEY)) as Projects | undefined) ?? NO_PROJECTS,
  save: (projects) => memory.set(KEY, projects),
})
