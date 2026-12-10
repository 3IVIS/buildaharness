// Reading a design file from disk, then exporting. The one place the exporter reads its input.
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { ExportError } from './errors.js'
import { exportDesign, type ExportOptions, type ExportResult } from './export.js'

export async function exportFromFile(designPath: string, options: ExportOptions): Promise<ExportResult> {
  let text: string
  try {
    text = await readFile(designPath, 'utf8')
  } catch (e) {
    throw new ExportError('The design cannot be read:', [{ path: designPath, message: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'no such file' : String(e) }])
  }
  let design: unknown
  try {
    design = JSON.parse(text)
  } catch (e) {
    throw new ExportError('The design is not JSON:', [{ path: designPath, message: e instanceof Error ? e.message : String(e) }])
  }
  // the app modules that custom actions call are read from the app project: the folder above `design/`, or the design's own folder
  const modules: Record<string, string> = { ...options.modules }
  const raw = design as { app_modules?: Record<string, { path?: unknown }>; custom_actions?: Record<string, { fn?: { module?: string } }> } | null
  const here = dirname(designPath)
  const root = basename(here) === 'design' ? dirname(here) : here
  for (const a of Object.values(raw?.custom_actions ?? {})) {
    const path = a?.fn?.module ? raw?.app_modules?.[a.fn.module]?.path : undefined
    if (typeof path !== 'string' || modules[path] !== undefined || path.split('/').includes('..')) continue
    try {
      modules[path] = await readFile(join(root, path), 'utf8')
    } catch {
      // not there: the export says which module it lacks
    }
  }
  return exportDesign(design, { ...options, modules })
}
