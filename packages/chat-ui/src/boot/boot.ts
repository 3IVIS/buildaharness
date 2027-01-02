import { readDraft, writeDraft } from '../shared-ui/drafts'
import { applyStoredTheme } from '../shared-ui/theme'
import { applyLanguage } from '../shared-ui/language'
import { askSend, focusComposer, keepPendingSend } from './pending'
import './boot.css'

/** The same draft the chat's composer reads (App.tsx). */
const COMPOSER_KEY = 'composer:chat'

export interface Screen {
  mount: (root: HTMLElement) => void
}

export interface BootOptions {
  /** Offer the message box while loading. Off where something else comes first. */
  composer: boolean
  /** Test seam: how the page is loaded again. */
  reload?: () => void
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

const noDrop = (e: Event): void => e.preventDefault()

/**
 * The first screen. The assistant is large, so it is loaded after something usable is shown: what is typed here is the composer's own
 * draft, Send is remembered, and a load that fails says so with a way to try again.
 */
export async function boot(root: HTMLElement, load: () => Promise<Screen>, { composer, reload = () => window.location.reload() }: BootOptions): Promise<void> {
  applyLanguage()
  const status = el('p', 'boot__status', 'Loading Aielia…')
  status.setAttribute('role', 'status')
  const screen = el('div', 'boot')
  screen.append(status)
  let box: HTMLTextAreaElement | undefined
  let failed = false

  if (composer) {
    applyStoredTheme()
    box = el('textarea', 'boot__input')
    box.rows = 2
    box.placeholder = 'Message Aielia…'
    box.setAttribute('aria-label', 'Message Aielia')
    box.value = readDraft<string>(COMPOSER_KEY)?.value ?? ''
    const form = el('form', 'boot__composer')
    const send = el('button', 'boot__send', 'Send')
    form.append(box, send)
    const pressSend = (): void => {
      if (!box!.value.trim()) return
      askSend()
      // After a failed load the reason stays on screen; the message goes once "Try again" has worked.
      if (!failed) status.textContent = 'Your message will be sent as soon as Aielia has loaded.'
    }
    box.addEventListener('input', () => writeDraft(COMPOSER_KEY, box!.value, ''))
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
      e.preventDefault()
      pressSend()
    })
    form.addEventListener('submit', (e) => { e.preventDefault(); pressSend() })
    screen.prepend(el('header', 'boot__title', 'Aielia Chat'))
    screen.append(form)
    root.replaceChildren(screen)
    // A file dropped on a page that does not take it is opened in its place.
    window.addEventListener('dragover', noDrop)
    window.addEventListener('drop', noDrop)
  }
  const done = (): void => {
    window.removeEventListener('dragover', noDrop)
    window.removeEventListener('drop', noDrop)
  }

  try {
    const loaded = await load()
    if (box && document.activeElement === box) focusComposer()
    done()
    loaded.mount(root)
  } catch (error) {
    console.error('[could not load Aielia]', error)
    failed = true
    status.setAttribute('role', 'alert')
    status.textContent = 'Aielia could not be loaded. Check your connection and try again.'
    // Where the browser keeps nothing, the reload would lose the text.
    if (box?.value && readStored() === null) status.textContent += ' Copy your message first: this browser is not keeping it.'
    const retry = el('button', 'boot__retry', 'Try again')
    retry.type = 'button'
    // The page is loaded again: a browser remembers a failed import and would give the same failure.
    retry.addEventListener('click', () => { keepPendingSend(); reload() })
    status.after(retry)
    if (!composer) root.replaceChildren(screen)
  }
}

function readStored(): string | null {
  try { return window.localStorage.getItem(`aielia.draft:${COMPOSER_KEY}`) } catch { return null }
}
