/**
 * The text of Office files the browser can unpack itself: old Word (.doc), and PowerPoint (.pptx, .ppt). Only words are read: pictures,
 * charts and layout are left behind. The unpacking libraries are loaded only when such a file is dropped.
 */

export type OfficeFormat = 'doc' | 'pptx' | 'ppt'

/** What the page shows when a file cannot be read; the words are for the person who dropped it. */
const DAMAGED = 'That file could not be read. It may be damaged; try saving it again.'
const LOCKED = 'That file is protected by a password, so its text cannot be read. Save a copy without the password and try again.'

/** A very large or hostile file stops here rather than filling the tab. */
const MAX_CHARS = 2_000_000
const MAX_SLIDES = 1000

export async function officeText(bytes: ArrayBuffer, format: OfficeFormat): Promise<string> {
  const data = new Uint8Array(bytes)
  const zipped = data[0] === 0x50 && data[1] === 0x4b
  if (format === 'pptx' && zipped) return pptxText(data)
  // A locked .pptx is not a zip any more: it is the old container holding the encrypted package.
  const container = await openContainer(data)
  if (container.stream('EncryptedPackage')) throw new Error(LOCKED)
  if (format === 'doc') return docText(container)
  if (format === 'ppt') return pptText(container)
  throw new Error(DAMAGED)
}

interface Container { stream(name: string): Uint8Array | undefined }

async function openContainer(data: Uint8Array): Promise<Container> {
  const CFB = await import('cfb')
  let file: ReturnType<typeof CFB.read>
  try { file = CFB.read(data, { type: 'array' }) } catch { throw new Error(DAMAGED) }
  return {
    stream: (name) => {
      const entry = CFB.find(file, name)
      return entry?.content ? Uint8Array.from(entry.content) : undefined
    },
  }
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength)
const utf16 = (b: Uint8Array): string => new TextDecoder('utf-16le').decode(b)

/** Old Word: the text lives in pieces, listed by the table stream (MS-DOC, "Retrieving Text"). */
function docText(container: Container): string {
  const word = container.stream('WordDocument')
  if (!word || word.length < 0x1aa) throw new Error(DAMAGED)
  const flags = view(word).getUint16(0x0a, true)
  if (flags & 0x0100) throw new Error(LOCKED)
  const table = container.stream(flags & 0x0200 ? '1Table' : '0Table')
  if (!table) throw new Error(DAMAGED)
  try {
    const head = view(word)
    const wanted = Math.min(head.getUint32(0x4c, true), MAX_CHARS)
    let at = head.getUint32(0x01a2, true)
    const end = at + head.getUint32(0x01a6, true)
    const t = view(table)
    while (at < end && table[at] === 0x01) at += 3 + t.getUint16(at + 1, true)
    if (table[at] !== 0x02) throw new Error(DAMAGED)
    const length = t.getUint32(at + 1, true)
    const plc = at + 5
    const pieces = (length - 4) / 12
    const cp1252 = new TextDecoder('windows-1252')
    let out = ''
    for (let i = 0; i < pieces && out.length < wanted; i++) {
      const count = Math.min(t.getUint32(plc + (i + 1) * 4, true) - t.getUint32(plc + i * 4, true), wanted - out.length)
      const fc = t.getUint32(plc + (pieces + 1) * 4 + i * 8 + 2, true)
      const packed = (fc & 0x40000000) !== 0
      const offset = packed ? (fc & 0x3fffffff) / 2 : fc
      const slice = word.subarray(offset, offset + count * (packed ? 1 : 2))
      out += packed ? cp1252.decode(slice) : utf16(slice)
    }
    return tidyWord(out)
  } catch (error) {
    throw error instanceof RangeError ? new Error(DAMAGED) : error
  }
}

/** Word's own marks become plain ones: paragraphs, cells and line breaks; of a field, only what it shows is kept. */
function tidyWord(raw: string): string {
  let out = ''
  const hidden: boolean[] = []
  for (const ch of raw) {
    if (ch === '\u0013') hidden.push(true)
    else if (ch === '\u0014') hidden[hidden.length - 1] = false
    else if (ch === '\u0015') hidden.pop()
    else if (hidden.includes(true)) continue
    else if (ch === '\r' || ch === '\u000b' || ch === '\u000c') out += '\n'
    else if (ch === '\u0007') out += '\t'
    else if (ch === '\t' || ch === '\n' || ch >= ' ') out += ch
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

// PowerPoint 97 record types (MS-PPT).
const SLIDE_CONTAINER = 1006
const MASTER_CONTAINER = 1016
const NOTES_CONTAINER = 1008
const SLIDE_PERSIST = 1011
const TEXT_UTF16 = 4000
const TEXT_BYTES = 4008
const SLIDE_LIST = 4080

/** Old PowerPoint: records inside records. A slide's words are in the outline list, in its own drawing, or both in turn. */
function pptText(container: Container): string {
  const doc = container.stream('PowerPoint Document')
  if (!doc) throw new Error(DAMAGED)
  const d = view(doc)
  const outline: string[][] = []
  const drawn: string[][] = []
  let size = 0
  const walk = (from: number, to: number, into: string[] | undefined, inList: boolean): void => {
    let current = into
    for (let at = from; at + 8 <= to && size < MAX_CHARS;) {
      const first = d.getUint16(at, true)
      const type = d.getUint16(at + 2, true)
      const end = Math.min(at + 8 + d.getUint32(at + 4, true), to)
      const body = (): Uint8Array => doc.subarray(at + 8, end)
      if (inList && type === SLIDE_PERSIST) outline.push((current = []))
      else if (type === TEXT_UTF16 || type === TEXT_BYTES) {
        // In the single-byte form each byte is the low byte of a character.
        const text = (type === TEXT_UTF16 ? utf16(body()) : String.fromCharCode(...body().subarray(0, 60_000))).replace(/[\r\u000b]/g, '\n').trim()
        if (text && current) { current.push(text); size += text.length }
      } else if ((first & 0x0f) === 0x0f && type !== MASTER_CONTAINER && type !== NOTES_CONTAINER) {
        if (type === SLIDE_CONTAINER && drawn.length < MAX_SLIDES) { const mine: string[] = []; drawn.push(mine); walk(at + 8, end, mine, false) }
        // The outline list with instance 0 is the slides'; the others are masters' and notes'.
        else if (type === SLIDE_LIST) { if (first >> 4 === 0) walk(at + 8, end, undefined, true) }
        else walk(at + 8, end, current, inList)
      }
      at = end
    }
  }
  walk(0, doc.length, undefined, false)
  return slides(Array.from({ length: Math.max(outline.length, drawn.length) }, (_, i) => [...(outline[i] ?? []), ...(drawn[i] ?? [])]))
}

const slides = (all: string[][]): string => all.map((lines, i) => (lines.length ? `Slide ${i + 1}\n${lines.join('\n')}` : '')).filter(Boolean).join('\n\n')

/** PowerPoint: a zip of XML, one file a slide, in the order the presentation lists them, each with its speaker notes. */
async function pptxText(data: Uint8Array): Promise<string> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(data).catch(() => { throw new Error(DAMAGED) })
  const xml = async (path: string): Promise<Document | undefined> => {
    const text = await zip.file(path)?.async('string')
    return text && text.length <= MAX_CHARS * 4 ? new DOMParser().parseFromString(text, 'application/xml') : undefined
  }
  const named = (doc: Document, name: string): Element[] => Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === name)
  /** The files a part points at, by relationship id, as paths in the zip. */
  const relations = async (part: string): Promise<Map<string, { type: string; path: string }>> => {
    const cut = part.lastIndexOf('/')
    const doc = await xml(`${part.slice(0, cut)}/_rels/${part.slice(cut + 1)}.rels`)
    return new Map((doc ? named(doc, 'Relationship') : []).map((r) => [r.getAttribute('Id') ?? '', { type: r.getAttribute('Type') ?? '', path: new URL(r.getAttribute('Target') ?? '', `zip:/${part}`).pathname.slice(1) }]))
  }
  const paragraphs = (doc: Document): string[] =>
    named(doc, 'p').map((p) => Array.from(p.getElementsByTagName('*')).map((e) => (e.localName === 't' ? e.textContent ?? '' : e.localName === 'br' ? '\n' : '')).join('').trim()).filter(Boolean)

  const main = 'ppt/presentation.xml'
  const presentation = await xml(main)
  if (!presentation) throw new Error(DAMAGED)
  const rels = await relations(main)
  const order = named(presentation, 'sldId').map((s) => rels.get(s.getAttribute('r:id') ?? '')?.path).filter((p): p is string => !!p)
  const out: string[][] = []
  let size = 0
  for (const path of order.slice(0, MAX_SLIDES)) {
    if (size >= MAX_CHARS) break
    const slide = await xml(path)
    const lines = slide ? paragraphs(slide) : []
    const notesPath = [...(await relations(path)).values()].find((r) => r.type.endsWith('/notesSlide'))?.path
    const notes = notesPath ? await xml(notesPath) : undefined
    // A notes page also holds the slide number as a field of its own.
    const said = notes ? paragraphs(notes).filter((line) => !/^\d+$/.test(line)) : []
    if (said.length) lines.push(`Notes: ${said.join('\n')}`)
    size += lines.join('').length
    out.push(lines)
  }
  return slides(out)
}
