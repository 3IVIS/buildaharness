import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ScreenVisible } from './screen-visible'
import { createPortal } from 'react-dom'
import { BACK_DIALOG, useBackCloses } from './back-layers'
import { placeBy } from './place-by'
import { Icon, ICON_PATHS } from './icons'
import './dictation.css'
import { safeStorage } from './safe-storage'

// The browser's own speech recognition. No audio passes through Aielia; where the browser sends it is the browser's business, which the
// person is told before the first recording and again while it listens.
export const DICTATION_NOTICE =
  'Dictation uses your browser’s speech recognition. In most browsers your voice is sent to the browser maker’s servers (for Chrome, Google; for Safari, Apple) to be turned into text. Aielia itself does not receive or keep the audio.'
export const DICTATION_LISTENING = 'Listening. Your browser turns the speech into text, usually on its maker’s servers.'
const AGREED_KEY = 'aielia.dictationNotice'

interface Recognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

const recognitionClass = (): (new () => Recognition) | undefined => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed for this page.',
  'service-not-allowed': 'This browser does not allow speech recognition here.',
  'audio-capture': 'No microphone was found.',
  network: 'The browser’s speech service could not be reached.',
  'no-speech': 'Nothing was heard.',
}

const agreedBefore = (): boolean => safeStorage.getItem(AGREED_KEY) === '1'

/** A microphone button that adds what is said to the message being written. Renders nothing where the browser has no speech recognition. */
export function DictationButton({ value, onText, disabled, className }: { value: string; onText: (next: string) => void; disabled?: boolean; className?: string }): React.JSX.Element | null {
  const [listening, setListening] = useState(false)
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const running = useRef<Recognition | null>(null)
  // Read when words arrive, so typing during dictation is kept.
  const latest = useRef({ value, onText })
  latest.current = { value, onText }
  useEffect(() => () => running.current?.abort(), [])
  // A screen that is kept while another is shown must not go on listening.
  const visible = useContext(ScreenVisible)
  useEffect(() => {
    if (visible) return
    running.current?.abort()
    setAsking(false)
    setProblem(null)
  }, [visible])
  const button = useRef<HTMLButtonElement | null>(null)
  const note = useRef<HTMLSpanElement | null>(null)
  const [place, setPlace] = useState<React.CSSProperties | undefined>(undefined)
  const shown = asking || listening || problem !== null
  // The note is drawn on the page itself, so no column or sheet can clip it or be pushed sideways by it.
  useLayoutEffect(() => {
    if (!shown) return
    // Over the whole compose box where the button has one, so the words being written stay in sight, and over the host's controls above it.
    const compose = button.current?.closest('[data-popup-over]')
    const above = compose?.parentElement?.querySelector(':scope > [data-popup-keep-clear]')
    const put = (): void => { if (button.current) setPlace(placeBy(button.current, 300, above ?? compose)) }
    put()
    // Those controls grow when something is picked in them.
    const grown = above && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(put) : undefined
    grown?.observe(above!)
    window.addEventListener('resize', put)
    window.addEventListener('scroll', put, true)
    return () => { grown?.disconnect(); window.removeEventListener('resize', put); window.removeEventListener('scroll', put, true) }
    // The box grows as words arrive, so the note moves with it.
  }, [shown, value])
  useEffect(() => { if (asking) note.current?.querySelector('button')?.focus() }, [asking, place !== undefined]) // eslint-disable-line react-hooks/exhaustive-deps
  // The question and a problem close on Escape and on a press elsewhere; the note that says it is listening stays while it listens.
  useEffect(() => {
    if (!asking && problem === null) return
    const close = (): void => { setAsking(false); setProblem(null) }
    const away = (e: Event): void => { if (!note.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close() }
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      const inside = note.current?.contains(document.activeElement)
      close()
      if (inside) button.current?.focus()
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', escape, true)
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', escape, true) }
  }, [asking, problem])
  useBackCloses(asking, () => setAsking(false), BACK_DIALOG)
  const Speech = recognitionClass()
  if (!Speech) return null

  function start(): void {
    setAsking(false)
    setProblem(null)
    const recognition = new Speech!()
    recognition.continuous = true
    recognition.interimResults = false
    recognition.lang = navigator.language
    recognition.onresult = (event) => {
      let said = ''
      for (let i = event.resultIndex; i < event.results.length; i++) if (event.results[i]!.isFinal) said += event.results[i]![0]!.transcript
      if (!said.trim()) return
      const before = latest.current.value
      const next = `${before}${before && !/\s$/.test(before) ? ' ' : ''}${said.trim()}`
      latest.current.value = next
      latest.current.onText(next)
    }
    recognition.onerror = (event) => { if (event.error !== 'aborted') setProblem(PROBLEMS[event.error] ?? 'Dictation stopped with an error.') }
    recognition.onend = () => { running.current = null; setListening(false) }
    try {
      recognition.start()
    } catch (error) {
      console.error('[could not start dictation]', error)
      setProblem('Dictation could not be started.')
      return
    }
    running.current = recognition
    setListening(true)
  }

  function press(): void {
    if (listening) running.current?.stop()
    else if (agreedBefore()) start()
    else setAsking(!asking)
  }

  function agree(): void {
    safeStorage.setItem(AGREED_KEY, '1')
    start()
  }

  const label = listening ? 'Stop dictation' : 'Dictate'
  return (
    <span className="dictation">
      <button ref={button} type="button" className={`dictation__button${listening ? ' is-on' : ''}${className ? ` ${className}` : ''}`} aria-label={label} title={listening ? label : `${label}. ${DICTATION_NOTICE}`} aria-pressed={listening} disabled={disabled && !listening} onClick={press}>
        <Icon d={ICON_PATHS.mic} />
      </button>
      {shown && createPortal(
        asking ? (
          <span ref={note} className="dictation__note" style={place} role="dialog" aria-label="Before you dictate">
            <span>{DICTATION_NOTICE}</span>
            <span className="dictation__choices">
              <button type="button" onClick={agree}>Start dictation</button>
              <button type="button" onClick={() => { setAsking(false); button.current?.focus() }}>Not now</button>
            </span>
          </span>
        ) : (
          <span ref={note} className="dictation__note" style={place} role="status">{problem ?? DICTATION_LISTENING}</span>
        ),
        document.body,
      )}
    </span>
  )
}
