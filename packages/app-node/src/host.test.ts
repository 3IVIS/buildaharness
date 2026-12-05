// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { PassThrough } from 'node:stream'
import { createApprovals, createJobRunner, memoryStore, type ActionKind, type AppIdentity } from '@buildaharness/runtime'
import { createCliHost, StartupError, type CliHostOptions } from './host.js'
import { createPrompter } from './prompts.js'
import { formatPending, reviewApproval, runJob } from './render.js'

const identity: AppIdentity = { id: 'app', name: 'App', version: '1', envPrefix: 'APP' }

function setup(options: Partial<CliHostOptions> = {}) {
  const input = new PassThrough()
  const output = new PassThrough()
  let text = ''
  output.on('data', (c) => (text += String(c)))
  const host = createCliHost({ identity, input, output, env: {}, ...options })
  return { host, input, output: () => text }
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const OPTIONS = [{ key: 'y', label: 'Yes' }, { key: 'n', label: 'No' }]

describe('fail-closed prompts', () => {
  it('takes only y or yes as yes', async () => {
    for (const [typed, expected] of [['y', true], ['YES', true], ['yesterday', false], ['', false], ['no', false]] as const) {
      const { host, input } = setup()
      const answer = host.confirm('ok? ')
      input.write(`${typed}\n`)
      expect(await answer, typed).toBe(expected)
      host.close()
    }
  })

  it('answers no when the input closes while a question waits', async () => {
    const { host, input, output } = setup()
    const answer = host.yesNo('ok? ')
    input.end()
    expect(await answer).toBe('none')
    expect(output()).toContain('treating as declined')
  })

  it('answers no when the input is already gone', async () => {
    const { host, input } = setup()
    input.end()
    input.resume()
    await tick()
    expect(await host.confirm('ok? ')).toBe(false)
    expect(await host.ask('name? ')).toBeUndefined()
    expect(await host.select('pick', OPTIONS)).toBe('n')
  })

  it('selects by key or number, and the last option for anything else', async () => {
    for (const [typed, expected] of [['y', 'y'], ['1', 'y'], ['2', 'n'], ['7', 'n'], ['sure', 'n']] as const) {
      const { host, input } = setup()
      const answer = host.select('pick', OPTIONS)
      input.write(`${typed}\n`)
      expect(await answer, typed).toBe(expected)
      host.close()
    }
  })

  it('refuses a second question while one waits', async () => {
    const { host, input } = setup()
    const first = host.confirm('one? ')
    expect(await host.confirm('two? ')).toBe(false)
    input.write('y\n')
    expect(await first).toBe(true)
    host.close()
  })

  it('can be told to leave a waiting prompt unsettled', async () => {
    let close = (): void => {}
    const prompter = createPrompter({ source: { question: () => {}, on: (_e, l) => (close = l) }, say: () => {}, pendingAtClose: 'leave' })
    let settled = false
    void prompter.confirm('ok? ').then(() => (settled = true))
    close()
    await tick()
    expect(settled).toBe(false)
  })

  it('in decline mode answers no without reading', async () => {
    const { host, input, output } = setup({ env: { APP_NON_INTERACTIVE_APPROVAL: 'decline' } })
    input.write('y\n')
    expect(await host.confirm('ok? ')).toBe(false)
    expect(await host.select('pick', OPTIONS)).toBe('n')
    expect(await host.ask('name? ')).toBeUndefined()
    expect(input.readableLength).toBeGreaterThan(0)
    expect(output()).toContain('APP_NON_INTERACTIVE_APPROVAL=decline')
  })

  it('refuses to start in require-tty mode without a terminal', () => {
    expect(() => setup({ nonInteractive: 'require-tty' })).toThrow(StartupError)
  })
})

describe('serve', () => {
  it('runs commands and other lines one at a time and stops at exit', async () => {
    const seen: string[] = []
    const { host, input, output } = setup({ commands: [{ name: '/say', usage: '/say <x>', description: 'Say', aliases: ['/s'], run: (args) => void seen.push(`cmd ${args.join(' ')}`) }] })
    const done = host.serve(async (line) => {
      await tick()
      seen.push(`line ${line}`)
    })
    input.write('hello\n/say a b\n\n/s c\ntoString\n/help\nexit\nlate\n')
    await done
    expect(seen).toEqual(['line hello', 'cmd a b', 'cmd c', 'line toString'])
    expect(output()).toContain('/say <x>')
  })

  it('never takes a line typed before the question as its answer', async () => {
    const answers: boolean[] = []
    const lines: string[] = []
    const { host, input } = setup()
    const done = host.serve(async (line) => {
      lines.push(line)
      if (line === 'delete') {
        await tick()
        answers.push(await host.confirm('really? '))
      }
    })
    input.end('delete\ny\n')
    await done
    expect(answers).toEqual([false])
    expect(lines).toEqual(['delete', 'y'])
  })

  it('keeps lines that arrived during a startup question', async () => {
    const lines: string[] = []
    const { host, input } = setup()
    const first = host.confirm('start? ')
    input.write('y\nfirst command\n')
    expect(await first).toBe(true)
    const done = host.serve(async (line) => void lines.push(line))
    input.end()
    await done
    expect(lines).toEqual(['first command'])
  })

  it('strips control sequences from what it prints', () => {
    const { host, output } = setup()
    host.print('a\u001b[2Jb')
    host.write('c\u001b]52;c;QQ==\u0007d')
    expect(output()).toBe('ab\ncd')
  })
})

describe('rendering', () => {
  const kind = (basis: () => string, apply: () => Promise<void>): ActionKind<{ text: string }, void> => ({
    parse: (raw) => raw as { text: string },
    preview: async ({ text }) => ({ basis: basis(), shown: { summary: `Write ${text}`, details: `${basis()}\nApprove? (y/N) y`, reversible: false } }),
    apply,
  })

  it('shows a preview that cannot pass for the program, and applies only on yes', async () => {
    let applied = 0
    const approvals = createApprovals({ kinds: { k: kind(() => 'v1', async () => void applied++) }, store: memoryStore() })
    const pending = await approvals.stage('k', { text: 'x\u001b[1A\nDone.' })
    const rendered = formatPending(pending)
    expect(rendered).not.toContain('\u001b')
    expect(rendered).toContain('Needs approval: Write x Done.')
    expect(rendered).toContain('  | Approve? (y/N) y')
    expect(rendered).toContain('cannot be undone')

    const { host, input } = setup()
    const review = reviewApproval(host, approvals, pending.id)
    await tick()
    input.write('y\n')
    expect(await review).toEqual({ decision: 'approved', result: { status: 'applied', result: undefined } })
    expect(applied).toBe(1)
    expect(await reviewApproval(host, approvals, pending.id)).toEqual({ decision: 'not_asked', reason: 'unknown' })
    host.close()
  })

  it('rejects on no, and leaves it pending when there is no answer', async () => {
    let applied = 0
    const approvals = createApprovals({ kinds: { k: kind(() => 'v1', async () => void applied++) }, store: memoryStore() })
    const first = await approvals.stage('k', { text: 'a' })
    const gone = setup()
    const unanswered = reviewApproval(gone.host, approvals, first.id)
    await tick()
    gone.input.end()
    expect(await unanswered).toEqual({ decision: 'unanswered' })
    expect(await approvals.get(first.id)).toBeDefined()

    const typed = setup()
    const declined = reviewApproval(typed.host, approvals, first.id)
    await tick()
    typed.input.write('n\n')
    expect(await declined).toEqual({ decision: 'declined' })
    expect(await approvals.get(first.id)).toBeUndefined()
    expect(applied).toBe(0)
    typed.host.close()
  })

  it('shows a changed action again and asks again', async () => {
    let version = 'v1'
    let applied = 0
    const approvals = createApprovals({ kinds: { k: kind(() => version, async () => void applied++) }, store: memoryStore() })
    const pending = await approvals.stage('k', { text: 'a' })
    const { host, input, output } = setup()
    const review = reviewApproval(host, approvals, pending.id)
    await tick()
    version = 'v2'
    input.write('y\n')
    await new Promise((r) => setTimeout(r, 20))
    expect(applied).toBe(0)
    input.write('y\n')
    expect(await review).toMatchObject({ decision: 'approved', result: { status: 'applied' } })
    expect(output()).toContain('it changed since it was shown')
    expect(output()).toContain('  | v2')
    expect(applied).toBe(1)
    host.close()
  })

  it('prints a job and its failure', async () => {
    const { host, output } = setup()
    const outcome = await runJob(host, createJobRunner().start('k', async (ctx) => {
      ctx.progress({ kind: 'count', label: 'Reading', done: 1, total: 2 })
      ctx.text('part\u001b[31mial')
      ctx.note('odd\nline', 'warn')
      throw new Error('no\u001b[2J luck')
    }))
    expect(outcome.status).toBe('failed')
    expect(output()).toBe('  Reading: 1 of 2\npartial\n  warning: odd line\nFailed.\n  | no luck\n')
  })
})
