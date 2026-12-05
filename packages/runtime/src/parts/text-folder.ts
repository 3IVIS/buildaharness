// The portable folder form of a text and the data about it, as a map from path to text so a browser database, an exported folder and a terminal runner all
// use one layout:  <text file>, <meta file> (JSON, with its own format version), <sourceDir>/<id>.txt (stored source passages, kept out of the meta file),
// <versionDir>/<n>.json (saved versions, numbered from 1 and padded to four digits).
// Loading either succeeds completely or refuses with a message naming what could not be read. Nothing is partly loaded.
// Generic over the meta, source and version types; the app supplies how to read them. Pure: no node:* and no DOM imports.

export type TextFolder = Record<string, string>

export interface TextBundle<M, V> {
  markdown: string
  meta: M
  snapshots: V[]
}

export type TextFolderLoad<M, V> = { ok: true; bundle: TextBundle<M, V> } | { ok: false; reason: string }

export interface TextFolderLayout<M, Src extends { id: string }, V> {
  textPath: string
  metaPath: string
  /** Folder of stored passages (default `sources`) and of versions (default `versions`). */
  sourceDir?: string
  versionDir?: string
  sourcesOf(meta: M): readonly Src[]
  withSources(meta: M, sources: Src[]): M
  /** The stored passage of a source, kept out of the meta file. */
  passageOf(source: Src): string | undefined
  /** The source without its passage. */
  withoutPassage(source: Src): Src
  withPassage(source: Src, passage: string): Src
  /** True when the source had a passage when it was saved, so its file must be there. */
  hadPassage(source: Src): boolean
  /** Reads the meta file's JSON completely (checks its format version), or refuses with a reason. */
  readMeta(raw: unknown): { ok: true; meta: M } | { ok: false; reason: string }
  /** Reads one stored version, or refuses with a reason (the path is passed to name it). */
  readVersion(raw: unknown, path: string): { ok: true; version: V } | { ok: false; reason: string }
}

export interface TextFolderFormat<M, V> {
  serialize(bundle: TextBundle<M, V>): TextFolder
  load(folder: TextFolder): TextFolderLoad<M, V>
}

export function defineTextFolder<M, Src extends { id: string }, V>(layout: TextFolderLayout<M, Src, V>): TextFolderFormat<M, V> {
  const sourceDir = layout.sourceDir ?? 'sources'
  const versionDir = layout.versionDir ?? 'versions'
  const sourcePath = (id: string): string => `${sourceDir}/${id}.txt`
  const versionPath = (n: number): string => `${versionDir}/${String(n).padStart(4, '0')}.json`
  return {
    serialize(bundle) {
      const folder: TextFolder = { [layout.textPath]: bundle.markdown }
      const lean = layout.withSources(
        bundle.meta,
        layout.sourcesOf(bundle.meta).map((s) => {
          const passage = layout.passageOf(s)
          if (passage !== undefined) folder[sourcePath(s.id)] = passage
          return layout.withoutPassage(s)
        }),
      )
      folder[layout.metaPath] = JSON.stringify(lean, null, 2)
      bundle.snapshots.forEach((snap, i) => {
        folder[versionPath(i + 1)] = JSON.stringify(snap)
      })
      return folder
    },
    load(folder) {
      if (typeof folder[layout.textPath] !== 'string') return { ok: false, reason: `The folder has no ${layout.textPath}.` }
      if (typeof folder[layout.metaPath] !== 'string') return { ok: false, reason: `The folder has no ${layout.metaPath}.` }
      let raw: unknown
      try {
        raw = JSON.parse(folder[layout.metaPath])
      } catch {
        return { ok: false, reason: `${layout.metaPath} is not valid JSON.` }
      }
      const parsed = layout.readMeta(raw)
      if (!parsed.ok) return parsed

      // Passages: every source that had one when saved must have its file. A missing file is reported, not skipped.
      const missing: string[] = []
      const sources = layout.sourcesOf(parsed.meta).map((s) => {
        if (!layout.hadPassage(s)) return s
        const passage = folder[sourcePath(s.id)]
        if (typeof passage !== 'string') {
          missing.push(sourcePath(s.id))
          return s
        }
        return layout.withPassage(s, passage)
      })
      if (missing.length > 0) return { ok: false, reason: `Stored source passages are missing: ${missing.join(', ')}.` }

      const snapshots: V[] = []
      const versionPaths = Object.keys(folder).filter((p) => p.startsWith(`${versionDir}/`) && p.endsWith('.json')).sort()
      for (const path of versionPaths) {
        let snap: unknown
        try {
          snap = JSON.parse(folder[path])
        } catch {
          return { ok: false, reason: `${path} is not valid JSON.` }
        }
        const v = layout.readVersion(snap, path)
        if (!v.ok) return v
        snapshots.push(v.version)
      }
      return { ok: true, bundle: { markdown: folder[layout.textPath], meta: layout.withSources(parsed.meta, sources), snapshots } }
    },
  }
}
