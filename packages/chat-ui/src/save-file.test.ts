// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as download from './download-blob'
import { saveFile } from './save-file'

const invoke = vi.fn()
const writeFile = vi.fn()
let desktop = false
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a), isTauri: () => desktop }))
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: (...a: unknown[]) => writeFile(...a) }))

afterEach(() => { vi.restoreAllMocks(); invoke.mockReset(); writeFile.mockReset(); desktop = false })

describe('saving a file', () => {
  it('asks where in the desktop app, whose webview ignores a download link', async () => {
    desktop = true
    const link = vi.spyOn(download, 'downloadBlob').mockImplementation(() => undefined)
    invoke.mockResolvedValueOnce('/Users/me/plan.md')
    expect(await saveFile('plan.md', 'hi', 'text/markdown')).toBe(true)
    expect(writeFile).toHaveBeenCalledWith('/Users/me/plan.md', new TextEncoder().encode('hi'))
    expect(link).not.toHaveBeenCalled()
  })

  it('downloads in a browser', async () => {
    const link = vi.spyOn(download, 'downloadBlob').mockImplementation(() => undefined)
    await saveFile('plan.md', 'hi', 'text/markdown')
    expect(link).toHaveBeenCalledWith(expect.any(Blob), 'plan.md')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('is the only way any screen hands out a file', () => {
    const root = resolve(__dirname)
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : [])
    const own = files(root).filter((f) => /downloadBlob|\.download\s*=|<a [^>]*\sdownload[\s=>]/.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f))
    expect(own.sort()).toEqual(['download-blob.ts', 'save-file.ts'])
  })
})
