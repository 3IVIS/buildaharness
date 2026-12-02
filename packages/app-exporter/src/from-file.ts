// Reading a design file from disk, then exporting. The one place the exporter reads its input.
import { readFile } from 'node:fs/promises'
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
  return exportDesign(design, options)
}
