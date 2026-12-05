// The four on-disk stores a file-backed assistant keeps under one data folder, one sub-folder each: transcripts, experience, checkpoints
// and reminders. The folder names are the stored layout (existing installs read them), so they are fixed here and nowhere else.
// The file backend is a port. Shared part (parts.file_app_stores).
import { FileSystemAdapter } from '../memory/filesystem'
import { FileSystemExperienceStore } from '../experience-store/filesystem-experience-store'
import { InMemoryReminderStore } from '../reminders/reminder-store'
import type { FsBackend } from '../memory/fs-backend'

export interface FileAppStores {
  memory: FileSystemAdapter
  experienceStore: FileSystemExperienceStore
  checkpointStore: FileSystemAdapter
  reminderStore: InMemoryReminderStore
}

/** Opens the four stores under `baseDir` over `backend`. */
export async function createFileAppStores(backend: FsBackend, baseDir: string): Promise<FileAppStores> {
  return {
    memory: new FileSystemAdapter({ backend, baseDir, namespace: 'transcripts' }),
    experienceStore: await FileSystemExperienceStore.create({ backend, baseDir, namespace: 'experience' }),
    checkpointStore: new FileSystemAdapter({ backend, baseDir, namespace: 'checkpoints' }),
    reminderStore: new InMemoryReminderStore(new FileSystemAdapter({ backend, baseDir, namespace: 'reminders' })),
  }
}
