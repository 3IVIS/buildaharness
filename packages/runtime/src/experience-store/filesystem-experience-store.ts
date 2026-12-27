import { InMemoryExperienceStore, type ExperienceStoreData } from '@buildaharness/harness'
import type { FsBackend } from '../memory/fs-backend'
import { SnapshotExperienceStore } from './snapshot-experience-store'

export interface FileSystemExperienceStoreOptions {
  backend: FsBackend
  baseDir: string
  namespace?: string
}

/**
 * Filesystem-backed ExperienceStore (see SnapshotExperienceStore): a full snapshot is written
 * to disk in the background after every mutation via the injected FsBackend.
 */
export class FileSystemExperienceStore extends SnapshotExperienceStore {
  private constructor(
    inner: InMemoryExperienceStore,
    private readonly backend: FsBackend,
    private readonly path: string,
  ) {
    super(inner)
  }

  /** Async factory — loads any prior snapshot before the store is usable. */
  static async create(opts: FileSystemExperienceStoreOptions): Promise<FileSystemExperienceStore> {
    const dir = `${opts.baseDir}/${opts.namespace ?? 'default'}`
    await opts.backend.mkdir(dir)
    const path = `${dir}/experience.json`
    const raw = await opts.backend.readTextFile(path)
    let inner = new InMemoryExperienceStore()
    if (raw) {
      try {
        inner = InMemoryExperienceStore.fromJSON(JSON.parse(raw) as ExperienceStoreData)
      } catch {
        // A truncated/corrupt snapshot (e.g. a crash mid-write) must not stop startup; learning restarts empty.
      }
    }
    return new FileSystemExperienceStore(inner, opts.backend, path)
  }

  private writeChain: Promise<unknown> = Promise.resolve()

  protected persist(): void {
    // Chained so snapshots reach disk in mutation order (concurrent writes could land an older one last).
    this.writeChain = this.writeChain
      .then(() => this.backend.writeTextFile(this.path, JSON.stringify(this.inner.toJSON())))
      .catch(() => {})
  }
}
