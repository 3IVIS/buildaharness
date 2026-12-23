import { fitAttachment, type AttachedFile } from '@buildaharness/aielia'
import { readFileText } from './write/file-text'

/** Reads dropped, picked or pasted files into attachments beside `already`; `problems` says, in plain words, what was left out and why. */
export async function attachFiles(files: readonly File[], already: readonly AttachedFile[], read: (file: File) => Promise<string> = readFileText): Promise<{ added: AttachedFile[]; problems: string[] }> {
  const added: AttachedFile[] = []
  const problems: string[] = []
  for (const file of files) {
    if (file.type.startsWith('image/')) { problems.push(`${file.name}: pictures cannot be read yet.`); continue }
    let text: string
    try {
      text = await read(file)
    } catch (error) {
      console.error('[could not read a file]', error)
      problems.push(`${file.name} could not be read.`)
      continue
    }
    // A zero byte means this is not a text file.
    if (text.includes('\u0000')) { problems.push(`${file.name} is not a text, PDF or Word file.`); continue }
    if (!text.trim()) { problems.push(`${file.name} has no text in it.`); continue }
    const fitted = fitAttachment({ name: file.name, text }, [...already, ...added])
    if (!fitted) { problems.push(`${file.name} was left out: the files already fill one message.`); continue }
    added.push(fitted.file)
    if (fitted.cut) problems.push(`Only the first ${fitted.file.text.length.toLocaleString('en-US')} characters of ${file.name} were attached.`)
  }
  return { added, problems }
}
