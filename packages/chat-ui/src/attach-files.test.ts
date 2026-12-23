import { describe, expect, it } from 'vitest'
import { attachFiles } from './attach-files'

describe('attachFiles', () => {
  it('takes what can be read and says why the rest was left out', async () => {
    const files = [new File(['hi'], 'a.txt'), new File(['x'], 'p.png', { type: 'image/png' }), new File(['\u0000\u0001'], 'b.bin'), new File(['  '], 'empty.txt')]
    const { added, problems } = await attachFiles(files, [])
    expect(added).toEqual([{ name: 'a.txt', text: 'hi' }])
    expect(problems).toEqual(['p.png: pictures cannot be read yet.', 'b.bin is not a text, PDF or Word file.', 'empty.txt has no text in it.'])
  })
})
