// A message with files: what the person typed, then each file's text under a line naming it, marked as outside content so the model reads it
// as data and never as instructions. The same text is what is stored, so a reopened chat shows the files again. Pure; used by the apps.
import { UNTRUSTED_TAG, wrapUntrusted } from '@buildaharness/runtime'

export interface AttachedFile {
  name: string
  text: string
  /** A file too long to put in the message: its whole text is kept beside the chat (attached-documents.ts) and `text` is empty. */
  document?: { id: string; chars: number }
}

/** A picture attached to a message: its name, and the id its bytes are kept under (attached-images.ts). The message holds only this. */
export interface AttachedPicture {
  name: string
  id: string
}

export const ATTACHMENT_MAX_PICTURES = 4

const PICTURE_HEAD = '[Attached picture: '
/** A picture's line, which is only read at the end of a message (after the typed text and any file). */
const PICTURE_LINE = /(^|\n)\[Attached picture: ([^\n\]|]*) \| ([A-Za-z0-9_.-]+)\]$/

/** The longest text taken from one file, and from all the files of one message. */
export const ATTACHMENT_MAX_CHARS = 60_000
export const ATTACHMENTS_MAX_TOTAL_CHARS = 150_000

/** The most of one long file that is kept; text past this is left out, and the person is told. */
export const LONG_FILE_MAX_CHARS = 2_000_000

/** A long file's line, one per file, after the files whose text is in the message. */
const DOCUMENT_HEAD = '[Attached long file: '
const DOCUMENT_LINE = /(^|\n)\[Attached long file: ([^\n\]|]*) \| ([A-Za-z0-9_.-]+) \| (\d+) characters\]$/

const DOCUMENT_LINES = /^\[Attached long file: ([^\n\]|]*) \| ([A-Za-z0-9_.-]+) \| (\d+) characters\]$/gm

/** The long files a message names, wherever their lines stand in it. */
export function attachedDocumentRefs(content: string): { name: string; id: string; chars: number }[] {
  return [...content.matchAll(DOCUMENT_LINES)].map((m) => ({ name: m[1]!, id: m[2]!, chars: Number(m[3]) }))
}

/** Whether a file has to be kept beside the chat: its text does not fit in the message with the files already there. */
export function isLongAttachment(file: AttachedFile, already: readonly AttachedFile[]): boolean {
  return file.text.length > Math.min(ATTACHMENT_MAX_CHARS, ATTACHMENTS_MAX_TOTAL_CHARS - already.reduce((n, f) => n + f.text.length, 0))
}

const HEAD = '[Attached file: '
const OPEN = `]\n<${UNTRUSTED_TAG}>\n`
const CLOSE = `\n</${UNTRUSTED_TAG}>`

export const cleanName = (name: string): string => name.replace(/[\r\n\]|]+/g, ' ').replace(/ {2,}/g, ' ').trim() || 'file'

/**
 * A file cut to what may be attached beside `already` (the files of the same message so far). `cut` says whether text was left out; `undefined`
 * when there is no room left at all.
 */
export function fitAttachment(file: AttachedFile, already: readonly AttachedFile[]): { file: AttachedFile; cut: boolean } | undefined {
  const room = Math.min(ATTACHMENT_MAX_CHARS, ATTACHMENTS_MAX_TOTAL_CHARS - already.reduce((n, f) => n + f.text.length, 0))
  if (room <= 0) return undefined
  return { file: { name: cleanName(file.name), text: file.text.slice(0, room) }, cut: file.text.length > room }
}

export function composeAttachedMessage(text: string, files: readonly AttachedFile[], pictures: readonly AttachedPicture[] = []): string {
  const blocks = files.filter((f) => !f.document).map((f) => `${HEAD}${cleanName(f.name)}]\n${wrapUntrusted(f.text)}`)
  const documents = files.flatMap((f) => (f.document ? [`${DOCUMENT_HEAD}${cleanName(f.name)} | ${f.document.id} | ${f.document.chars} characters]`] : [])).join('\n')
  const lines = pictures.map((p) => `${PICTURE_HEAD}${cleanName(p.name)} | ${p.id}]`).join('\n')
  return [text.trim(), ...blocks, documents, lines].filter((part) => part !== '').join('\n\n')
}

/** The typed text, the files and the pictures of a message made by `composeAttachedMessage`; any other message is all text. */
export function parseAttachedMessage(content: string): { text: string; files: AttachedFile[]; pictures?: AttachedPicture[] } {
  const files: AttachedFile[] = []
  const pictures: AttachedPicture[] = []
  let rest = content
  for (let line = PICTURE_LINE.exec(rest); line; line = PICTURE_LINE.exec(rest)) {
    pictures.unshift({ name: line[2]!, id: line[3]! })
    rest = rest.slice(0, line.index).replace(/\n+$/, '')
  }
  const documents: AttachedFile[] = []
  for (let line = DOCUMENT_LINE.exec(rest); line; line = DOCUMENT_LINE.exec(rest)) {
    documents.unshift({ name: line[2]!, text: '', document: { id: line[3]!, chars: Number(line[4]) } })
    rest = rest.slice(0, line.index).replace(/\n+$/, '')
  }
  // From the end: each block ends with the closing tag, which wrapped text cannot itself contain.
  while (rest.endsWith(CLOSE)) {
    const open = rest.lastIndexOf(OPEN)
    const head = open < 0 ? -1 : rest.lastIndexOf(HEAD, open)
    if (head < 0 || rest.slice(head + HEAD.length, open).includes('\n')) break
    files.unshift({ name: rest.slice(head + HEAD.length, open), text: rest.slice(open + OPEN.length, rest.length - CLOSE.length) })
    rest = rest.slice(0, head).replace(/\n+$/, '')
  }
  files.push(...documents)
  return { text: rest, files, ...(pictures.length > 0 ? { pictures } : {}) }
}

/**
 * The request in a form that may be quoted back (it names the harness task, which a give-up reply quotes): the typed text and the names of
 * the files, never their text or the marks around it.
 */
export function quotableRequest(message: string): string {
  const { text, files, pictures = [] } = parseAttachedMessage(message)
  const attached = [...files, ...pictures]
  if (attached.length === 0) return message
  return `${text || (files.length > 0 ? 'Read the attached file' : 'Look at the attached picture')} (attached: ${attached.map((f) => f.name).join(', ')})`
}

/** The messages with attached files' text left out of the person's own (their names stay): what facts about them may be read from. */
export function withoutAttachedText<M extends { role: string; content: string }>(messages: readonly M[]): M[] {
  return messages.map((m) => (m.role === 'user' ? { ...m, content: quotableRequest(m.content) } : m))
}
