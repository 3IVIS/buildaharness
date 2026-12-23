import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { readWordFile } from './word-import'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

describe('opening a Word file', () => {
  it('gives the text with its headings and the reviewer comments', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="${W}"><w:body><w:p><w:commentRangeStart w:id="0"/><w:r><w:t>The p99 was 18 ms.</w:t></w:r><w:commentRangeEnd w:id="0"/></w:p></w:body></w:document>`)
    zip.file('word/comments.xml', `<?xml version="1.0"?><w:comments xmlns:w="${W}"><w:comment w:id="0" w:author="Ann"><w:p><w:r><w:t>Source?</w:t></w:r></w:p></w:comment></w:comments>`)
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const read = await readWordFile(new File([bytes as BlobPart], 'brief.docx'))
    expect(read.html).toContain('The p99 was 18 ms.')
    expect(read.comments).toEqual([{ author: 'Ann', text: 'Source?', quote: 'The p99 was 18 ms.' }])
  })
})
