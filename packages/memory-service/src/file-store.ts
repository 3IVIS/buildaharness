// A file-backed store: one JSON file per owner under a directory, written atomically (temp file, then rename), so a crash leaves either the
// old or the new file. One process owns the directory (the lock is in memory); for several writers use the Postgres store.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OwnerMapStore, type OwnerData } from './store'

/** Owner ids contain ':' and arbitrary characters; the file name is their base64url form, so no owner can name a path. */
export function ownerFileName(owner: string): string {
  return `${Buffer.from(owner, 'utf8').toString('base64url')}.json`
}

export class FileMemoryStore extends OwnerMapStore {
  constructor(private readonly dir: string) {
    super()
  }

  protected async load(owner: string): Promise<OwnerData | undefined> {
    try {
      const raw = JSON.parse(await readFile(join(this.dir, ownerFileName(owner)), 'utf8')) as { owner?: string } & Partial<OwnerData>
      if (raw.owner !== owner) return undefined
      return { lists: raw.lists ?? {}, state: raw.state ?? {} }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw err
    }
  }

  protected async persist(owner: string, data: OwnerData): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const file = join(this.dir, ownerFileName(owner))
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, JSON.stringify({ owner, ...data }), 'utf8')
    await rename(tmp, file)
  }
}
