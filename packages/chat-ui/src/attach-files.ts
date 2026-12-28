import { fitAttachment, ATTACHMENT_MAX_PICTURES, type AttachedFile, type AttachedPicture } from '@buildaharness/aielia'
import { NOT_TEXT_REASON } from '@buildaharness/runtime'
import { documentFormatForFile } from '@buildaharness/aielia'
import { pdfPagePictures, readFileText } from './write/file-text'

/** How a picture is taken in: whether the chosen model reads pictures, and where its bytes are kept (which gives the id it is known by). */
export interface PictureIntake {
  accepted: boolean
  already: number
  keep(file: File): Promise<string>
}

/** Reads dropped, picked or pasted files into attachments beside `already`; `problems` says, in plain words, what was left out and why. */
export async function attachFiles(files: readonly File[], already: readonly AttachedFile[], intake?: PictureIntake, read: (file: File) => Promise<string> = readFileText, draw: typeof pdfPagePictures = pdfPagePictures): Promise<{ added: AttachedFile[]; pictures: AttachedPicture[]; problems: string[] }> {
  const added: AttachedFile[] = []
  const pictures: AttachedPicture[] = []
  const problems: string[] = []
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      if (!intake?.accepted) problems.push(`${file.name}: the model you picked cannot read pictures. Pick one that can, or attach a text file.`)
      else if (intake.already + pictures.length >= ATTACHMENT_MAX_PICTURES) problems.push(`${file.name} was left out: one message takes ${ATTACHMENT_MAX_PICTURES} pictures.`)
      else {
        try {
          pictures.push({ name: file.name || 'picture', id: await intake.keep(file) })
        } catch (error) {
          console.error('[could not read a picture]', error)
          problems.push(`${file.name} could not be read. PNG, JPEG, GIF and WebP pictures work.`)
        }
      }
      continue
    }
    let text: string
    try {
      text = await read(file)
    } catch (error) {
      console.error('[could not read a file]', error)
      problems.push(error instanceof Error && error.message === NOT_TEXT_REASON ? `${file.name} is not a text, PDF, Word or PowerPoint file.` : `${file.name} could not be read.`)
      continue
    }
    // A zero byte means this is not a text file.
    if (text.includes('\u0000')) { problems.push(`${file.name} is not a text, PDF, Word or PowerPoint file.`); continue }
    if (!text.trim()) {
      // A PDF without text is a scan: its pages can still be read as pictures, by a model that reads them.
      if (documentFormatForFile(file) !== 'pdf') { problems.push(`${file.name} has no text in it.`); continue }
      const room = ATTACHMENT_MAX_PICTURES - (intake?.already ?? 0) - pictures.length
      if (!intake?.accepted) problems.push(`${file.name} has no text in it (it looks scanned). Pick a model that reads pictures, and its pages can be attached as pictures.`)
      else if (room <= 0) problems.push(`${file.name} was left out: one message takes ${ATTACHMENT_MAX_PICTURES} pictures.`)
      else {
        try {
          const { pages, total } = await draw(file, room)
          for (const page of pages) pictures.push({ name: page.name, id: await intake.keep(page) })
          problems.push(total > pages.length
            ? `${file.name} looks scanned, so only its first ${pages.length} of ${total} pages were attached, as pictures.`
            : `${file.name} looks scanned, so its ${total === 1 ? 'page was' : `${total} pages were`} attached as ${total === 1 ? 'a picture' : 'pictures'}.`)
        } catch (error) {
          console.error('[could not draw a PDF]', error)
          problems.push(`${file.name} has no text in it, and its pages could not be drawn as pictures.`)
        }
      }
      continue
    }
    const fitted = fitAttachment({ name: file.name, text }, [...already, ...added])
    if (!fitted) { problems.push(`${file.name} was left out: the files already fill one message.`); continue }
    added.push(fitted.file)
    if (fitted.cut) problems.push(`Only the first ${fitted.file.text.length.toLocaleString('en-US')} characters of ${file.name} were attached.`)
  }
  return { added, pictures, problems }
}
