import { readWordComments, type WordComment } from '@buildaharness/runtime'

/** A Word file as an article to open: its text as HTML (headings and lists kept, pictures left out) and the reviewers' comments. */
export async function readWordFile(file: File): Promise<{ html: string; comments: WordComment[] }> {
  const bytes = await file.arrayBuffer()
  const [mammoth, { default: JSZip }] = await Promise.all([import('mammoth'), import('jszip')])
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw new Error('That file could not be read as a Word document.') })
  const xml = async (name: string): Promise<string> => (await zip.file(`word/${name}.xml`)?.async('string')) ?? ''
  const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
  return { html: value, comments: readWordComments(await xml('document'), await xml('comments'), await xml('commentsExtended')) }
}
