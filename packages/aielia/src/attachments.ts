// A message with files: what the person typed, then each file's text under a line naming it, marked as outside content so the model reads it
// as data and never as instructions. The same text is what is stored, so a reopened chat shows the files again. Pure; used by the apps.
import { UNTRUSTED_TAG, wrapUntrusted } from '@buildaharness/runtime'

export interface AttachedFile {
  name: string
  text: string
}

/** The longest text taken from one file, and from all the files of one message. */
export const ATTACHMENT_MAX_CHARS = 60_000
export const ATTACHMENTS_MAX_TOTAL_CHARS = 150_000

const HEAD = '[Attached file: '
const OPEN = `]\n<${UNTRUSTED_TAG}>\n`
const CLOSE = `\n</${UNTRUSTED_TAG}>`

const cleanName = (name: string): string => name.replace(/[\r\n\]]+/g, ' ').trim() || 'file'

/**
 * A file cut to what may be attached beside `already` (the files of the same message so far). `cut` says whether text was left out; `undefined`
 * when there is no room left at all.
 */
export function fitAttachment(file: AttachedFile, already: readonly AttachedFile[]): { file: AttachedFile; cut: boolean } | undefined {
  const room = Math.min(ATTACHMENT_MAX_CHARS, ATTACHMENTS_MAX_TOTAL_CHARS - already.reduce((n, f) => n + f.text.length, 0))
  if (room <= 0) return undefined
  return { file: { name: cleanName(file.name), text: file.text.slice(0, room) }, cut: file.text.length > room }
}

export function composeAttachedMessage(text: string, files: readonly AttachedFile[]): string {
  const blocks = files.map((f) => `${HEAD}${cleanName(f.name)}]\n${wrapUntrusted(f.text)}`)
  return [text.trim(), ...blocks].filter((part) => part !== '').join('\n\n')
}

/** The typed text and the files of a message made by `composeAttachedMessage`; any other message is all text. */
export function parseAttachedMessage(content: string): { text: string; files: AttachedFile[] } {
  const files: AttachedFile[] = []
  let rest = content
  // From the end: each block ends with the closing tag, which wrapped text cannot itself contain.
  while (rest.endsWith(CLOSE)) {
    const open = rest.lastIndexOf(OPEN)
    const head = open < 0 ? -1 : rest.lastIndexOf(HEAD, open)
    if (head < 0 || rest.slice(head + HEAD.length, open).includes('\n')) break
    files.unshift({ name: rest.slice(head + HEAD.length, open), text: rest.slice(open + OPEN.length, rest.length - CLOSE.length) })
    rest = rest.slice(0, head).replace(/\n+$/, '')
  }
  return { text: rest, files }
}

/**
 * The request in a form that may be quoted back (it names the harness task, which a give-up reply quotes): the typed text and the names of
 * the files, never their text or the marks around it.
 */
export function quotableRequest(message: string): string {
  const { text, files } = parseAttachedMessage(message)
  if (files.length === 0) return message
  return `${text || 'Read the attached file'} (attached: ${files.map((f) => f.name).join(', ')})`
}
