import { invoke, isTauri } from '@tauri-apps/api/core'
import { documentFileName, markdownToHtml } from '@buildaharness/runtime'
import './print-document.css'

/**
 * PDF for every app: the text is laid out in a print-only part of the page and the window is printed, where "Save as PDF" makes the file.
 * The browser's own fonts do the work, so every language and emoji comes out, and no PDF library is shipped. One path in the browser and
 * in the desktop app, whose webview has no `window.print` of its own and is asked through a command.
 */
export async function printDocument(markdown: string, meta: { title?: string; name?: string } = {}): Promise<void> {
  document.querySelector('.print-root')?.remove()
  const root = document.createElement('div')
  root.className = 'print-root'
  // The shared builder escapes every piece of text and drops unsafe link addresses.
  const page = new DOMParser().parseFromString(markdownToHtml(markdown, { title: meta.title }), 'text/html')
  root.append(...Array.from(page.body.childNodes))
  document.body.append(root)
  document.body.classList.add('printing-document')
  // The browser offers the page's title as the file name.
  const before = document.title
  document.title = documentFileName(meta.name || meta.title)
  const done = (): void => {
    window.removeEventListener('afterprint', done)
    document.title = before
    document.body.classList.remove('printing-document')
    root.remove()
  }
  window.addEventListener('afterprint', done)
  try {
    if (isTauri()) await invoke('print_window', { title: document.title })
    else window.print()
  } catch (error) {
    done()
    throw error
  }
}
