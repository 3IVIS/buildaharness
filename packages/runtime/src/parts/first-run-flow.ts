/**
 * The first-run flow: pick a provider, get a key, check it, save the choice. A state machine that returns what to show and what to
 * ask next; a terminal feeds it typed lines, a form feeds it field values. `runFirstRun` drives it over a prompt port.
 * Pure: no Node, no DOM, nothing is read or written except through the ports.
 */
import { checkApiKeyFormat, cleanApiKey, type KeyProvider, type KeyTestResult } from './provider-setup'

export interface FirstRunProvider extends Pick<KeyProvider, 'rule'> {
  /** The value saved as the backend. */
  id: string
  name: string
  /** One line on who this is for and what it costs. */
  blurb: string
  /** What a valid key starts with, told to the user before the key prompt. */
  keyPrefix: string
  /** Numbered walkthrough for someone with no account yet. */
  steps: readonly string[]
  /** Optional second walkthrough ("protect your wallet"). */
  safety?: { title: string; urlLabel: string; steps: readonly string[] }
  /** A longer page on the website. */
  guide?: { label: string }
}

/** The wording only the app knows. */
export interface FirstRunCopy {
  /** The app's name, in "lets <name> use your account". */
  appName: string
  /** Printed first, before the provider list. */
  welcome: readonly string[]
  /** Printed when the user skips the provider choice. */
  skipped: readonly string[]
  /** Printed when no working key was entered; gets the provider's id. */
  noKey: (providerId: string) => readonly string[]
  /** Printed after the choice is saved; gets the provider's name. */
  saved: (providerName: string) => readonly string[]
}

export interface FirstRunOptions {
  providers: readonly FirstRunProvider[]
  copy: FirstRunCopy
  /** What is saved for a chosen provider and key, e.g. { llmBackend, apiKey }. */
  patchFor: (providerId: string, key: string) => Record<string, unknown>
  /** Whether a key can be checked live. False skips the "Checking your key" step. */
  canTest?: boolean
  /** How many times the user may re-paste a rejected key. Default 3. */
  maxKeyAttempts?: number
}

export type FirstRunState =
  | { step: 'choose' }
  | { step: 'key'; provider: number; attempt: number }
  | { step: 'testing'; provider: number; attempt: number; key: string }
  | { step: 'done'; outcome: 'skipped' | 'no_key' | 'saved'; patch?: Record<string, unknown> }

export interface FirstRunTurn {
  state: FirstRunState
  /** Lines to show before anything else. */
  lines: string[]
  /** The question to ask next; the answer goes to `firstRunAnswer`. */
  ask?: string
  /** A key to test live; the result goes to `firstRunKeyTested`. */
  testKey?: { provider: number; key: string }
}

const KEY_PROMPT = 'Paste your API key (or just Enter to skip): '

/** The opening turn: the welcome and the provider list. */
export function firstRunStart(options: FirstRunOptions): FirstRunTurn {
  const { providers, copy } = options
  const lines = ['', ...copy.welcome, '', 'Which AI provider do you have (or want to use)?', '']
  providers.forEach((p, i) => {
    lines.push(`  ${i + 1}) ${p.name}`)
    lines.push(`     ${p.blurb}`)
  })
  lines.push('')
  return { state: { step: 'choose' }, lines, ask: `Type 1-${providers.length} and press Enter (or just Enter to skip): ` }
}

function keyIntro(p: FirstRunProvider, appName: string): string[] {
  const lines = ['', `To connect ${p.name}, you need an “API key” — a password-like code that lets ${appName} use your account.`, 'Here’s how to get one:', '']
  p.steps.forEach((step, i) => lines.push(`  ${i + 1}. ${step}`))
  if (p.safety) {
    lines.push('', `  ${p.safety.title}:`)
    p.safety.steps.forEach((step, i) => lines.push(`     ${i + 1}. ${step}`))
    lines.push(`     (${p.safety.urlLabel})`)
  }
  if (p.guide) lines.push('', `  Want every step spelled out, with the spending limit? See the step-by-step guide: ${p.guide.label}`)
  lines.push('', `The key starts with "${p.keyPrefix}". Paste it below when you have it.`, '')
  return lines
}

function noKey(options: FirstRunOptions, provider: number): FirstRunTurn {
  const p = options.providers[provider]!
  return { state: { step: 'done', outcome: 'no_key' }, lines: ['', ...options.copy.noKey(p.id), ''] }
}

/** The user's typed answer to the question the last turn asked. */
export function firstRunAnswer(state: FirstRunState, answer: string, options: FirstRunOptions): FirstRunTurn {
  const max = options.maxKeyAttempts ?? 3
  if (state.step === 'choose') {
    const picked = options.providers[Number(answer.trim()) - 1]
    if (!picked) return { state: { step: 'done', outcome: 'skipped' }, lines: ['', ...options.copy.skipped, ''] }
    return { state: { step: 'key', provider: Number(answer.trim()) - 1, attempt: 1 }, lines: keyIntro(picked, options.copy.appName), ask: KEY_PROMPT }
  }
  if (state.step !== 'key') return { state, lines: [] }
  const p = options.providers[state.provider]!
  const candidate = cleanApiKey(answer)
  if (candidate === '') return noKey(options, state.provider)
  const retry = (message: string): FirstRunTurn =>
    state.attempt >= max
      ? { state: { step: 'done', outcome: 'no_key' }, lines: [message, ...noKey(options, state.provider).lines] }
      : { state: { step: 'key', provider: state.provider, attempt: state.attempt + 1 }, lines: [message], ask: KEY_PROMPT }
  const problem = checkApiKeyFormat(p, candidate)
  if (problem) return retry(`  ✗ ${problem}`)
  if (options.canTest) {
    return { state: { step: 'testing', provider: state.provider, attempt: state.attempt, key: candidate }, lines: ['  Checking your key…'], testKey: { provider: state.provider, key: candidate } }
  }
  return saved(options, state.provider, candidate, [])
}

function saved(options: FirstRunOptions, provider: number, key: string, before: string[]): FirstRunTurn {
  const p = options.providers[provider]!
  return { state: { step: 'done', outcome: 'saved', patch: options.patchFor(p.id, key) }, lines: [...before, '', ...options.copy.saved(p.name), ''] }
}

/** The result of the live key test the last turn asked for. */
export function firstRunKeyTested(state: FirstRunState, result: KeyTestResult, options: FirstRunOptions): FirstRunTurn {
  if (state.step !== 'testing') return { state, lines: [] }
  const max = options.maxKeyAttempts ?? 3
  if (result.status === 'invalid') {
    const message = `  ✗ ${result.message}`
    return state.attempt >= max
      ? { state: { step: 'done', outcome: 'no_key' }, lines: [message, ...noKey(options, state.provider).lines] }
      : { state: { step: 'key', provider: state.provider, attempt: state.attempt + 1 }, lines: [message], ask: KEY_PROMPT }
  }
  return saved(options, state.provider, state.key, result.status === 'unverified' ? [`  ! ${result.message}`] : [])
}

export interface FirstRunIo {
  ask: (question: string) => Promise<string>
  log: (line: string) => void
  testKey?: (providerId: string, key: string) => Promise<KeyTestResult>
  /** Saves the patch. Called once, only when a key was accepted. */
  save: (patch: Record<string, unknown>) => Promise<void>
}

/** Runs the flow to its end over a prompt port. Returns the outcome and what was saved. */
export async function runFirstRun(options: FirstRunOptions, io: FirstRunIo): Promise<{ outcome: 'skipped' | 'no_key' | 'saved'; patch?: Record<string, unknown> }> {
  const opts: FirstRunOptions = { ...options, canTest: Boolean(io.testKey) }
  let turn = firstRunStart(opts)
  for (;;) {
    const { state } = turn
    if (state.step === 'done' && state.outcome === 'saved' && state.patch) await io.save(state.patch)
    turn.lines.forEach(io.log)
    if (state.step === 'done') {
      return { outcome: state.outcome, ...(state.patch ? { patch: state.patch } : {}) }
    }
    if (turn.testKey) {
      const result = await io.testKey!(opts.providers[turn.testKey.provider]!.id, turn.testKey.key)
      turn = firstRunKeyTested(state, result, opts)
    } else {
      turn = firstRunAnswer(state, await io.ask(turn.ask!), opts)
    }
  }
}
