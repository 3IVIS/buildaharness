// A report file written from kept judgement records (README.md, "Report file"). Browser-safe: all I/O goes through FsBackend.
// The app writes the text, never the model: what a model said is data in it, cleaned of line breaks, hidden characters and markup.
// The file goes into a folder the user set, under a name the user set, through a temp file and a rename.
import type { FsBackend } from '../memory/fs-backend'
import { escapeFileName } from './documents'
import { judgedRecords, type RecordStore } from './judge-batch'
import { assertRealPathInWorkspace } from './workspace-path'

export interface ReportOptions {
  /** The first line of the report. */
  title: string
  /** A field to group by: of each record, or, with `itemsField`, of each element of that list. A record or element without it goes under "(none)". */
  groupBy?: string
  /** A field of the record that holds a list of objects, such as `items`; each element is listed on its own line. Without it each record is one line. */
  itemsField?: string
}

export interface ReportFileOptions extends ReportOptions {
  fs: FsBackend
  /** The folder the file goes into. It must exist. */
  folder: string
  /** A plain file name ending in `.md` or `.txt`. */
  fileName: string
}

/** A record with the id of the item it is about (its path). */
export interface ReportRow {
  id: string
  record: unknown
}

export interface ReportText {
  text: string
  /** Items with a current record. */
  answered: number
  /** Lines listed: elements of the list field, or records. */
  listed: number
  /** Items with no current record. */
  unanswered: number
  groups: number
  /** The report was cut at the size limit. */
  truncated: boolean
}

export interface ReportResult extends Omit<ReportText, 'text'> {
  /** The path written. */
  written: string
  /** False on a backend without rename: the file was written in place. */
  atomic: boolean
}

const MAX_CHARS = 1_000_000
const MAX_VALUE = 500
const NO_GROUP = '(none)'
/** The first line of every report written. A file that does not start with it is not a report of the app, and is never replaced. */
export const REPORT_MARKER = '<!-- report: written by the app, replaced on each run -->'
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}\.(md|txt)$/

/** One line of plain text: controls, line breaks and direction marks become a space, and what markdown reads is escaped. */
function plain(value: unknown, max = MAX_VALUE): string {
  const text = String(value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cut = text.length > max ? `${text.slice(0, max)}...` : text
  return cut.replace(/[\\`*_[\]<>]/g, (c) => `\\${c}`)
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const scalar = (x: unknown): x is string | number | boolean => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean'
const before = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** The text of the report. Pure: the same rows and options give the same text. */
export function buildReport(rows: readonly ReportRow[], unanswered: number, options: ReportOptions): ReportText {
  interface Line {
    group: string
    source: string
    fields: Record<string, unknown>
  }
  const lines: Line[] = []
  for (const row of [...rows].sort((a, b) => before(a.id, b.id))) {
    const record = isObject(row.record) ? row.record : {}
    const entries = options.itemsField === undefined ? [record] : Array.isArray(record[options.itemsField]) ? (record[options.itemsField] as unknown[]).filter(isObject) : []
    for (const fields of entries) {
      const key = options.groupBy === undefined ? undefined : fields[options.groupBy]
      lines.push({ group: key === undefined || key === null || !scalar(key) || String(key).trim() === '' ? NO_GROUP : String(key), source: row.id, fields })
    }
  }
  const groups = new Map<string, Line[]>()
  for (const line of lines) groups.set(options.groupBy === undefined ? '' : line.group, [...(groups.get(options.groupBy === undefined ? '' : line.group) ?? []), line])
  const keys = [...groups.keys()].sort((a, b) => (a === NO_GROUP ? 1 : b === NO_GROUP ? -1 : before(a, b)))

  const out: string[] = [`# ${plain(options.title, 200)}`, '', `${plural(rows.length, 'item', 'items')} with an answer, ${lines.length} listed.`, `Items with no answer yet: ${unanswered}.`, '']
  let size = out.join('\n').length
  let truncated = false
  const add = (text: string): boolean => {
    if (size + text.length + 1 > MAX_CHARS) {
      truncated = true
      return false
    }
    out.push(text)
    size += text.length + 1
    return true
  }
  render: for (const key of keys) {
    if (options.groupBy !== undefined && !(add(`## ${plain(key, 200)}`) && add(''))) break
    for (const line of groups.get(key)!) {
      const shown = Object.entries(line.fields)
        .filter(([name, value]) => name !== options.groupBy && scalar(value) && String(value) !== line.source && String(value).trim() !== '')
        .map(([name, value]) => `${plain(name, 60)}: ${plain(value)}`)
      if (!add(`- ${shown.length ? `${shown.join(', ')} ` : ''}(\`${line.source.replace(/`/g, "'").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')}\`)`)) break render
    }
    if (!add('')) break
  }
  if (truncated) {
    out.push('The report stops here: it was too long.', '')
  }
  return { text: out.join('\n'), answered: rows.length, listed: lines.length, unanswered, groups: options.groupBy === undefined ? 0 : keys.length, truncated }
}

/** The path the report goes to. Throws for a file name or folder that is not usable. */
function reportPath(folder: string, fileName: string): { dir: string; path: string; temp: string } {
  if (typeof fileName !== 'string' || !FILE_NAME.test(fileName) || fileName.includes('..')) {
    throw new Error(`The report file name "${escapeFileName(String(fileName))}" is not usable: it must be a plain name of letters, digits, dots, spaces and hyphens, ending in .md or .txt.`)
  }
  const dir = typeof folder === 'string' ? folder.replace(/\/+$/, '') : ''
  if (!dir || !dir.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(dir)) throw new Error('The report folder is not set to a full folder path.')
  return { dir, path: `${dir}/${fileName}`, temp: `${dir}/.${fileName}.tmp` }
}

/**
 * Builds the report from the items that have a current record in `store` and writes it into `folder`. Items with no current record
 * (never judged, or changed since) are counted, not listed. The old report stays whole if anything fails. A file that is not a
 * report this function wrote (it has no marker line) is never replaced.
 */
export async function writeReport<I, R>(items: readonly I[], spec: { id(item: I): string; basis?(item: I): string | Promise<string> }, store: Pick<RecordStore<R>, 'get'>, options: ReportFileOptions): Promise<ReportResult> {
  const { dir, path, temp } = reportPath(options.folder, options.fileName)
  const { fs } = options
  const info = await fs.stat?.(dir)
  if (fs.stat && !info?.isDirectory) throw new Error(`The report folder ${escapeFileName(dir)} does not exist.`)
  if ((await fs.stat?.(path))?.isDirectory) throw new Error(`The report cannot be written: ${escapeFileName(path)} is a folder.`)
  await assertRealPathInWorkspace(fs, dir, path)
  const existing = await fs.readTextFile(path)
  if (existing !== undefined && !existing.startsWith(REPORT_MARKER)) {
    throw new Error(`${escapeFileName(path)} exists and is not a report this app wrote, so it is not replaced. Choose another file name.`)
  }
  const found = await judgedRecords(items, spec, store)
  const built = buildReport(found.map((f) => ({ id: f.id, record: f.record })), items.length - found.length, options)
  const text = `${REPORT_MARKER}\n${built.text}`
  if (!fs.rename) {
    await fs.mkdir(dir)
    await fs.writeTextFile(path, text)
  } else {
    try {
      await fs.writeTextFile(temp, text)
      await fs.rename(temp, path)
    } catch (e) {
      await fs.removeFile(temp).catch(() => undefined)
      throw e
    }
  }
  const { text: _text, ...counts } = built
  return { written: path, atomic: fs.rename !== undefined, ...counts }
}
