// The checks a terminal app makes before it starts anything, and the lazy prompt its first-run questions share. Pure: the config problem,
// the approval mode, whether stdin is a terminal and the prompt itself are ports. The app turns a returned message into its own start error
// (so what is thrown, and what prints it, stay the app's). Shared part (parts.startup_checks).

export interface StartupCheckInput {
  /** Where the config file lives (named in the advice). */
  dataDir: string
  /** The message of a configuration problem the app found, if any. */
  configProblem?: string
  /** `require-tty` refuses to start without a terminal; any other value passes. */
  approvalMode?: string
  /** Whether stdin is a real terminal. */
  stdinIsTty: boolean
  /** The environment variable that sets the approval mode, named in the refusal. Default `ASSISTANT_NON_INTERACTIVE_APPROVAL`. */
  approvalEnvName?: string
  /** The app's name in the config message. Default `Aielia`. */
  appName?: string
}

/** The message to fail with, or undefined when the app may start. A configuration problem is reported first. Checked before anything else starts, so a session never fails deep in at its first approval. */
export function startupProblem(input: StartupCheckInput): string | undefined {
  const env = input.approvalEnvName ?? 'ASSISTANT_NON_INTERACTIVE_APPROVAL'
  if (input.configProblem !== undefined) {
    return `${input.appName ?? 'Aielia'} cannot start with this configuration: ${input.configProblem}\n` +
      `Fix it by setting the missing value (in the config file under ${input.dataDir}, or via the matching ASSISTANT_* environment variable), ` +
      'or by turning that feature off, then start again.'
  }
  if (input.approvalMode === 'require-tty' && !input.stdinIsTty) {
    return `${env}=require-tty is set, but stdin is not a real TTY ` +
      '(piped/scripted input). Refusing to start rather than fail confusingly at the first ' +
      'approval prompt — see README.md\'s "Non-interactive / scripted use" section for the ' +
      `alternative (${env}=decline).`
  }
  return undefined
}

/** A prompt that is opened on first use and closed once, however many questions share it. */
export interface LazyPrompt {
  ask: (question: string) => Promise<string>
  close: () => void
}

/** `open` makes the underlying prompt (e.g. a line reader); answers are trimmed. Nothing is opened until the first question. */
export function createLazyPrompt(open: () => { question(q: string, onAnswer: (answer: string) => void): void; close(): void }): LazyPrompt {
  let prompt: ReturnType<typeof open> | undefined
  return {
    ask: (question) => {
      prompt ??= open()
      const p = prompt
      return new Promise<string>((resolve) => { p.question(question, (answer) => resolve(answer.trim())) })
    },
    close: () => prompt?.close(),
  }
}
