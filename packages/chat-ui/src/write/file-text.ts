import { documentFormatForFile } from '@buildaharness/aielia'
import { unreadableAsText, NOT_TEXT_REASON } from '@buildaharness/runtime'

async function openPdf(file: File): Promise<import('pdfjs-dist').PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const data = new Uint8Array(await file.arrayBuffer())
  // The library's own words ("Invalid PDF structure") mean nothing to a writer.
  return pdfjs.getDocument({ data }).promise.catch((err: unknown) => {
    throw new Error((err as { name?: string } | null)?.name === 'PasswordException' ? 'That PDF is protected by a password, so its text cannot be read. Save a copy without the password and try again.' : 'That file could not be read as a PDF. It may be damaged; try exporting it again.')
  })
}

/** The longest side of a page picture: enough to read small print, not so large that one page fills the message. */
const PAGE_PICTURE_SIDE = 1600

/** The first `max` pages of a PDF drawn as pictures, for a scan that has no text to take out. `total` is how many pages it has. */
export async function pdfPagePictures(file: File, max: number): Promise<{ pages: File[]; total: number }> {
  const doc = await openPdf(file)
  const pages: File[] = []
  for (let n = 1; n <= Math.min(doc.numPages, max); n++) {
    const page = await doc.getPage(n)
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(2.5, PAGE_PICTURE_SIDE / Math.max(size.width, size.height)) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser could not draw the pages of that PDF.')
    await page.render({ canvasContext: context, viewport }).promise
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85))
    if (!blob) throw new Error('This browser could not draw the pages of that PDF.')
    pages.push(new File([blob], `${file.name} page ${n}.jpg`, { type: 'image/jpeg' }))
  }
  return { pages, total: doc.numPages }
}

/**
 * The text of a dropped file. Text and code files are read as they are; PDF, Word and PowerPoint files have their text extracted in the browser. The
 * extraction libraries are loaded only when such a file is dropped, so the page does not carry them otherwise. Throws a reason the writer can read.
 */
export async function readFileText(file: File): Promise<string> {
  const format = documentFormatForFile(file)
  if (format === 'docx') {
    const mammoth = await import('mammoth')
    const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    return value.trim()
  }
  if (format === 'doc' || format === 'pptx' || format === 'ppt') return (await import('./office-text')).officeText(await file.arrayBuffer(), format)
  if (format === 'pdf') {
    const doc = await openPdf(file)
    const pages: string[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent()
      pages.push(content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('').replace(/[ \t]+\n/g, '\n').trim())
    }
    return pages.filter(Boolean).join('\n\n')
  }
  const text = await file.text()
  if (unreadableAsText(text)) throw new Error(NOT_TEXT_REASON)
  return text
}
