// Prompts that fail closed: when no real answer can be read the result is "no", never "yes".
import { stripTerminalControls } from './terminal.js'

/** The part of a readline interface the prompts use. */
export interface PromptSource {
  question(query: string, callback: (answer: string) => void): void
  on(event: 'close', listener: () => void): unknown
}

export interface SelectOption {
  key: string
  label: string
}

/** `none`: nothing could be read (input closed or broken). Never treat it as consent. */
export type YesNoAnswer = 'yes' | 'no' | 'none'

export interface PrompterOptions {
  source: PromptSource
  /** Prints the prompter's own notices. */
  say(text: string): void
  /** True: `confirm` and `select` answer "no" without reading input. */
  decline?: boolean
  declineNotice?: string
  /** Which typed answers count as yes. Default: `y` or `yes`, any case. */
  isYes?(answer: string): boolean
  /**
   * What happens to a prompt that is waiting when the input closes. `decline` (default) answers it with "no";
   * `leave` never settles it (nothing is approved, and the process can end with the work unfinished).
   */
  pendingAtClose?: 'decline' | 'leave'
}

export interface Prompter {
  confirm(question: string): Promise<boolean>
  /** Like `confirm`, but tells a typed "no" apart from no answer at all. */
  yesNo(question: string): Promise<YesNoAnswer>
  /** The trimmed line, or undefined when nothing could be read. Reads input even when `decline` is set. */
  ask(question: string): Promise<string | undefined>
  /**
   * The chosen option's `key`, typed as the key or its number. Order the options with the safe one LAST: it is the
   * result of any other answer, of no answer, and of `decline`.
   */
  select(question: string, options: readonly SelectOption[]): Promise<string>
}

const DEFAULT_DECLINE_NOTICE = '[non-interactive mode: auto-declining]'
const defaultIsYes = (answer: string): boolean => ['y', 'yes'].includes(answer.trim().toLowerCase())

export function createPrompter(o: PrompterOptions): Prompter {
  const isYes = o.isYes ?? defaultIsYes
  let closed = false
  let waiting: (() => void) | undefined
  o.source.on('close', () => {
    closed = true
    if ((o.pendingAtClose ?? 'decline') === 'decline') waiting?.()
  })

  /** One question to the source; undefined when it cannot be answered. The question is asked synchronously, so no line slips past. */
  function read(query: string, failureNotice: string): Promise<string | undefined> {
    return new Promise((resolve) => {
      const fail = (): void => {
        waiting = undefined
        o.say(`\n[could not read a response — ${failureNotice}]`)
        resolve(undefined)
      }
      // A second question while one is waiting would be dropped by readline and never settle.
      if (closed || waiting) {
        o.say(`\n[could not read a response — ${failureNotice}]`)
        return resolve(undefined)
      }
      waiting = fail
      try {
        o.source.question(stripTerminalControls(query), (answer) => {
          waiting = undefined
          resolve(answer.trim())
        })
      } catch {
        fail()
      }
    })
  }

  const declined = (): boolean => {
    if (!o.decline) return false
    o.say(`\n${o.declineNotice ?? DEFAULT_DECLINE_NOTICE}`)
    return true
  }

  function yesNo(question: string): Promise<YesNoAnswer> {
    if (declined()) return Promise.resolve('no')
    return read(question, 'treating as declined').then((answer) => (answer === undefined ? 'none' : isYes(answer) ? 'yes' : 'no'))
  }

  return {
    yesNo,
    confirm: (question) => yesNo(question).then((answer) => answer === 'yes'),
    ask: (question) => read(question, 'treating as blank'),
    select(question, options) {
      const last = options[options.length - 1]
      if (!last) throw new Error('select() needs at least one option')
      if (declined()) return Promise.resolve(last.key)
      const lines = options.map((option, i) => `  ${i + 1}) [${option.key}] ${option.label.replace(/\n/g, ' ')}`).join('\n')
      return read(`${question}\n${lines}\n> `, 'treating as declined').then((answer) => {
        if (answer === undefined) return last.key
        const typed = answer.toLowerCase()
        const byKey = options.find((option) => option.key.toLowerCase() === typed)
        const byIndex = /^\d+$/.test(typed) ? options[Number(typed) - 1] : undefined
        return (byKey ?? byIndex)?.key ?? last.key
      })
    },
  }
}
