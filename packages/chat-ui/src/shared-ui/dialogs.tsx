import { t } from '../messages/shared'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { BACK_DIALOG, useBackCloses } from './back-layers'
import { useKeepFocus } from './focus-keeper'
import './focus-keeper.css'

export interface ConfirmOptions {
  yes?: string
  /** Something is lost for good: a title, a red button, and Cancel holds the focus. Said by the caller: the button's word cannot tell in every language. */
  danger?: boolean
  /** A heading; Cancel then holds the focus. A destructive question has one anyway (the button's words as a question). */
  title?: string
}

/**
 * Questions put to the writer from inside the page. The browser's own `window.prompt` and `window.confirm` are not used: a desktop webview
 * answers `prompt` with null at once and `confirm` with a Promise (which reads as "yes"), so a question could go unasked or be answered for the
 * writer. These work the same on every host.
 */
export interface Dialogs {
  /** Asks for a line of text. Resolves to the text (possibly empty), or undefined when the writer cancels. */
  ask(message: string, options?: { initial?: string }): Promise<string | undefined>
  /** Asks a yes-or-no question. Resolves to true only when the writer agrees. */
  confirm(message: string, options?: ConfirmOptions): Promise<boolean>
}

type Open = { kind: 'ask'; message: string; initial: string; done: (v: string | undefined) => void } | { kind: 'confirm'; message: string; yes: string; title: string | undefined; danger: boolean; done: (v: boolean) => void }

const Ctx = createContext<Dialogs | undefined>(undefined)

export function useDialogs(): Dialogs {
  const d = useContext(Ctx)
  if (!d) throw new Error('useDialogs needs a DialogProvider above it.')
  return d
}

export function DialogProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState<Open | undefined>()
  useKeepFocus()
  // A second question while one is open waits its turn rather than replacing it.
  const queue = useRef<Open[]>([])
  // Where the keyboard was before the first question: it goes back there when the last one is answered.
  const opener = useRef<HTMLElement[]>([])
  const lastFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const note = (e: FocusEvent): void => { if (e.target instanceof HTMLElement && !e.target.closest('.write__dialog')) lastFocus.current = e.target }
    document.addEventListener('focusin', note)
    return () => document.removeEventListener('focusin', note)
  }, [])
  const show = useCallback((o: Open): void => {
    const at = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : lastFocus.current
    if (at && !at.closest('.write__dialog') && opener.current.length === 0) opener.current = returnTargets(at)
    setOpen((cur) => { if (cur) { queue.current.push(o); return cur } return o })
  }, [])
  const next = useCallback((): void => { setOpen(queue.current.shift()) }, [])
  useEffect(() => {
    if (open || opener.current.length === 0) return
    const targets = opener.current
    opener.current = []
    giveBack(targets)
  }, [open])
  const dialogs = useMemo<Dialogs>(() => ({
    ask: (message, options) => new Promise((resolve) => show({ kind: 'ask', message, initial: options?.initial ?? '', done: resolve })),
    confirm: (message, options) => new Promise((resolve) => {
      const yes = options?.yes ?? t('yes')
      const danger = options?.danger ?? false
      show({ kind: 'confirm', message, yes, danger, title: options?.title ?? (danger ? t('asQuestion', { action: yes }) : undefined), done: resolve })
    }),
  }), [show])
  return (
    <Ctx.Provider value={dialogs}>
      {children}
      {open && <DialogBox key={open.message} open={open} onClose={next} />}
    </Ctx.Provider>
  )
}

/**
 * Focus to the first of `targets` that takes it: a menu item is still on the page in its closed menu but cannot be focused. A control that is
 * off while the answer is carried out, or gone with it, is the focus keeper's: it waits for it, or takes the part of the page it was in.
 */
function giveBack(targets: HTMLElement[]): void {
  for (const el of targets) {
    if (!el.isConnected) continue
    if ((el as HTMLButtonElement).disabled) return
    el.focus()
    if (document.activeElement === el) return
  }
}

/** The control that asked, then the button of the menu it sat in: a menu item is gone once its menu closes. */
function returnTargets(from: HTMLElement): HTMLElement[] {
  const targets = [from]
  for (let el = from.parentElement; el && el !== document.body; el = el.parentElement) {
    const button = el.querySelector<HTMLElement>(':scope > summary, :scope > [aria-haspopup]')
    if (button && button !== from) targets.push(button)
  }
  return targets
}

function DialogBox({ open, onClose }: { open: Open; onClose: () => void }): React.JSX.Element {
  const [text, setText] = useState(open.kind === 'ask' ? open.initial : '')
  const input = useRef<HTMLInputElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const title = open.kind === 'confirm' ? open.title : undefined
  useEffect(() => { (input.current ?? (title ? cancel.current : primary.current))?.focus() }, [title])
  const finish = (ok: boolean): void => {
    if (open.kind === 'ask') open.done(ok ? text : undefined)
    else open.done(ok)
    onClose()
  }
  // Tab stays in the box and Escape answers it, wherever the focus is (a press on the text moves it to the page).
  const answer = useRef(finish)
  answer.current = finish
  useBackCloses(true, () => answer.current(false), BACK_DIALOG)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answer.current(false); return }
      if (e.key !== 'Tab' || !box.current) return
      const stops = [...box.current.querySelectorAll<HTMLElement>('input, button')]
      const at = stops.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      stops[at < 0 ? 0 : (at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length]?.focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <div className="write write__dialog-backdrop" onMouseDown={(e) => {
      if (e.target !== e.currentTarget) return
      // Or the press would take the keyboard to the page after it has been given back.
      e.preventDefault()
      finish(false)
    }}>
      <div ref={box} className="write__dialog" role="dialog" aria-modal="true" aria-label={open.message}>
        <form onSubmit={(e) => { e.preventDefault(); finish(true) }}>
          {title && <h2 className="write__dialog-title">{title}</h2>}
          <p>{open.message}</p>
          {open.kind === 'ask' && <input ref={input} aria-label={t('yourAnswer')} value={text} onChange={(e) => setText(e.target.value)} />}
          <div className="write__rowacts">
            <button type="submit" ref={primary} className={open.kind === 'confirm' && open.danger ? 'write__primary write__primary--danger' : 'write__primary'}>{open.kind === 'ask' ? t('ok') : open.yes}</button>
            <button type="button" ref={cancel} onClick={() => finish(false)}>{t('cancel')}</button>
          </div>
        </form>
      </div>
    </div>
  )
}
