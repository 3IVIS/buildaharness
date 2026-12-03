import { describe, expect, it } from 'vitest'
import { folderFileAddress, isSkippedFolder, matchFolderFiles, pathInFolder, walkFolder } from './folder-reader'

describe('folder reader', () => {
  it('addresses a file by folder name and finds the path again', () => {
    const a = folderFileAddress('notes', 'a/b.md')
    expect(pathInFolder('notes', a)).toBe('a/b.md')
    expect(pathInFolder('other', a)).toBeUndefined()
  })
  it('skips dependency and build folders and walks the rest', async () => {
    expect(isSkippedFolder('node_modules')).toBe(true)
    const tree: Record<string, { name: string; directory: boolean }[]> = { '': [{ name: 'src', directory: true }, { name: 'node_modules', directory: true }, { name: 'a.md', directory: false }], src: [{ name: 'b.ts', directory: false }] }
    const files = await walkFolder(async (dir) => tree[dir] ?? [])
    expect(files.sort()).toEqual(['a.md', 'src/b.ts'])
  })
  it('matches file names against a query', () => {
    expect(matchFolderFiles(['src/app.ts', 'README.md'], 'readme')).toEqual(['README.md'])
  })
})
