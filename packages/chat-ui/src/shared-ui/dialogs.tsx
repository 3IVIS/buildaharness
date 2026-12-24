import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

export interface ConfirmOptions {
  yes?: string
  /** Something is lost for good: a title, a red button, and Cancel holds the focus. Left out, a "Delete…" button says so. */
  danger?: boolean
  /** The heading of a destructive question (default: the button's words as a question). */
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

type Open = { kind: 'ask'; message: string; initial: string; done: (v: string | undefined) => void } | { kind: 'confirm'; message: string; yes: string; title: string | undefined; done: (v: boolean) => void }

const Ctx = createContext<Dialogs | undefined>(undefined)

export function useDialogs(): Dialogs {
  const d = useContext(Ctx)
  if (!d) throw new Error('useDialogs needs a DialogProvider above it.')
  return d
}

export function DialogProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState<Open | undefined>()
  // A second question while one is open waits its turn rather than replacing it.
  const queue = useRef<Open[]>([])
  const show = useCallback((o: Open): void => { setOpen((cur) => { if (cur) { queue.current.push(o); return cur } return o }) }, [])
  const next = useCallback((): void => { setOpen(queue.current.shift()) }, [])
  const dialogs = useMemo<Dialogs>(() => ({
    ask: (message, options) => new Promise((resolve) => show({ kind: 'ask', message, initial: options?.initial ?? '', done: resolve })),
    confirm: (message, options) => new Promise((resolve) => {
      const yes = options?.yes ?? 'Yes'
      const danger = options?.danger ?? yes.startsWith('Delete')
      show({ kind: 'confirm', message, yes, title: danger ? options?.title ?? `${yes}?` : undefined, done: resolve })
    }),
  }), [show])
  return (
    <Ctx.Provider value={dialogs}>
      {children}
      {open && <DialogBox key={open.message} open={open} onClose={next} />}
    </Ctx.Provider>
  )
}

function DialogBox({ open, onClose }: { open: Open; onClose: () => void }): React.JSX.Element {
  const [text, setText] = useState(open.kind === 'ask' ? open.initial : '')
  const input = useRef<HTMLInputElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const title = open.kind === 'confirm' ? open.title : undefined
  useEffect(() => { (input.current ?? (title ? cancel.current : primary.current))?.focus() }, [title])
  const finish = (ok: boolean): void => {
    if (open.kind === 'ask') open.done(ok ? text : undefined)
    else open.done(ok)
    onClose()
  }
  return (
    <div className="write write__dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) finish(false) }}>
      <div className="write__dialog" role="dialog" aria-modal="true" aria-label={open.message} onKeyDown={(e) => { if (e.key === 'Escape') finish(false) }}>
        <form onSubmit={(e) => { e.preventDefault(); finish(true) }}>
          {title && <h2 className="write__dialog-title">{title}</h2>}
          <p>{open.message}</p>
          {open.kind === 'ask' && <input ref={input} aria-label="Your answer" value={text} onChange={(e) => setText(e.target.value)} />}
          <div className="write__rowacts">
            <button type="submit" ref={primary} className={title ? 'write__primary write__primary--danger' : 'write__primary'}>{open.kind === 'ask' ? 'OK' : open.yes}</button>
            <button type="button" ref={cancel} onClick={() => finish(false)}>{open.kind === 'ask' || title ? 'Cancel' : 'No'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}
