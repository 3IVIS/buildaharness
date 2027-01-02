import { t } from './messages/helpers'
import { fitAttachment, isLongAttachment, ATTACHMENT_MAX_PICTURES, LONG_FILE_MAX_CHARS, type AttachedFile, type AttachedPicture } from '@buildaharness/aielia'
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
export async function attachFiles(files: readonly File[], already: readonly AttachedFile[], intake?: PictureIntake, read: (file: File) => Promise<string> = readFileText, keepLong?: (text: string) => Promise<string>, draw: typeof pdfPagePictures = pdfPagePictures): Promise<{ added: AttachedFile[]; pictures: AttachedPicture[]; problems: string[] }> {
  const added: AttachedFile[] = []
  const pictures: AttachedPicture[] = []
  const problems: string[] = []
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      if (!intake?.accepted) problems.push(t('cannotReadPictures', { file: file.name }))
      else if (intake.already + pictures.length >= ATTACHMENT_MAX_PICTURES) problems.push(`${file.name} was left out: one message takes ${ATTACHMENT_MAX_PICTURES} pictures.`)
      else {
        try {
          pictures.push({ name: file.name || 'picture', id: await intake.keep(file) })
        } catch (error) {
          console.error('[could not read a picture]', error)
          problems.push(t('pictureNotRead', { file: file.name }))
        }
      }
      continue
    }
    let text: string
    try {
      text = await read(file)
    } catch (error) {
      console.error('[could not read a file]', error)
      problems.push(error instanceof Error && error.message === NOT_TEXT_REASON ? t('notSupported', { file: file.name }) : t('fileNotRead', { file: file.name }))
      continue
    }
    // A zero byte means this is not a text file.
    if (text.includes('\u0000')) { problems.push(t('notSupported', { file: file.name })); continue }
    if (!text.trim()) {
      // A PDF without text is a scan: its pages can still be read as pictures, by a model that reads them.
      if (documentFormatForFile(file) !== 'pdf') { problems.push(t('noText', { file: file.name })); continue }
      const room = ATTACHMENT_MAX_PICTURES - (intake?.already ?? 0) - pictures.length
      if (!intake?.accepted) problems.push(t('scannedNeedsModel', { file: file.name }))
      else if (room <= 0) problems.push(`${file.name} was left out: one message takes ${ATTACHMENT_MAX_PICTURES} pictures.`)
      else {
        try {
          const { pages, total } = await draw(file, room)
          for (const page of pages) pictures.push({ name: page.name, id: await intake.keep(page) })
          problems.push(total > pages.length
            ? t('scannedFirstPages', { file: file.name, pages: pages.length, total })
            : `${file.name} looks scanned, so its ${total === 1 ? 'page was' : `${total} pages were`} attached as ${total === 1 ? 'a picture' : 'pictures'}.`)
        } catch (error) {
          console.error('[could not draw a PDF]', error)
          problems.push(t('pagesNotDrawn', { file: file.name }))
        }
      }
      continue
    }
    if (keepLong && isLongAttachment({ name: file.name, text }, [...already, ...added])) {
      const whole = text.slice(0, LONG_FILE_MAX_CHARS)
      try {
        added.push({ name: file.name, text: '', document: { id: await keepLong(whole), chars: whole.length } })
      } catch (error) {
        console.error('[could not keep a long file]', error)
        problems.push(t('notKept', { file: file.name }))
        continue
      }
      if (text.length > whole.length) problems.push(t('onlyKept', { count: whole.length, file: file.name }))
      problems.push(text.length > whole.length ? t('longPart', { file: file.name, count: text.length }) : t('longWhole', { file: file.name, count: text.length }))
      continue
    }
    const fitted = fitAttachment({ name: file.name, text }, [...already, ...added])
    if (!fitted) { problems.push(t('leftOutFull', { file: file.name })); continue }
    added.push(fitted.file)
    if (fitted.cut) problems.push(t('onlyAttached', { count: fitted.file.text.length, file: file.name }))
  }
  return { added, pictures, problems }
}
