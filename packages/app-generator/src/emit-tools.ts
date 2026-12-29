// What a design's `tools` become: src/tools.ts, the manifest the tool gate and the harness read (each tool's effect and harness class), which
// tools are held for approval and by which decision, which answers are outside content, and which tools need a feature. Data only: nothing
// here runs a tool. Nothing is written for a design that has none.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { toolManifestFromDesign } from '@buildaharness/runtime'
import { Lines, importsUsed, prop, str, type ImportCandidate } from './text.js'
import { KIT, RT, assemble, type SectionFile, type, value } from './section-support.js'

const RUNTIME = '@buildaharness/runtime'

/** The manifest of a design's tools, as the tool gate reads it. */
export const designToolManifest = (d: Pick<AppDesign, 'tools'>) => toolManifestFromDesign(d.tools ?? {})

export function toolsFile(d: Pick<AppDesign, 'tools'>, header: string): string {
  const tools = d.tools ?? {}
  const manifest = designToolManifest(d)
  const code = new Lines()
  code.push("/** The tools and what each does to the world: `effect` is what the tool gate decides on, `effectClass` is the harness's view. */")
  code.block('export const TOOL_MANIFEST = {', () => {
    for (const [name, t] of Object.entries(manifest)) code.push(`${prop(name)}: { effect: ${str(t.effect)}, effectClass: ${str(t.effectClass)} },`)
  }, "} as const satisfies Record<string, { effect: ToolEffect; effectClass: 'read' | 'write' | 'execute' | 'network' }>")
  code.blank()
  code.push('export type ToolName = keyof typeof TOOL_MANIFEST', '')
  const entries = (pick: (t: (typeof tools)[string]) => string | undefined): [string, string][] =>
    Object.entries(tools).flatMap(([name, t]) => {
      const v = pick(t)
      return v === undefined ? [] : [[name, v] as [string, string]]
    })
  const record = (title: string, constant: string, rows: [string, string][]): void => {
    code.push(title)
    code.block(`export const ${constant}: Readonly<Partial<Record<ToolName, string>>> = {`, () => rows.forEach(([n, v]) => code.push(`${prop(n)}: ${str(v)},`)), '}')
    code.blank()
  }
  record('/** The decision that holds a tool\'s call until a person approves it. */', 'TOOL_STAGES', entries((t) => t.stage?.decision ?? t.stage?.app))
  record('/** The feature a tool needs; it does not exist while that feature is off. */', 'TOOL_ENABLED_BY', entries((t) => t.enabled_by))
  code.push('/** Tools whose answer is outside content: wrapped, and never taken as instructions. */')
  code.push(`export const UNTRUSTED_OUTPUT_TOOLS: readonly ToolName[] = [${entries((t) => (t.output === 'untrusted' ? 'x' : undefined)).map(([n]) => str(n)).join(', ')}]`)
  const hooked = Object.entries(tools).filter(([, t]) => t.use?.app !== undefined)
  if (hooked.length) {
    code.blank()
    code.push('/** The function the app supplies for a tool that names one (`use.app`): the loop calls it with what the model passed. */')
    code.block('export const TOOL_HOOKS = {', () => hooked.forEach(([n, t]) => code.push(`${prop(n)}: ${str(t.use!.app)},`)), '} as const')
    code.blank()
    code.push(
      'export type ToolHookName = (typeof TOOL_HOOKS)[keyof typeof TOOL_HOOKS]',
      '',
      '/** What an app supplies for the hooks: each gets the input and answers the text the model reads. */',
      'export type ToolHooks = Record<ToolHookName, (input: Record<string, unknown>) => Promise<string>>',
      '',
      '/** The bodies a loop takes (`ports.tools`), from the hooks. A tool that is held for approval (`stage`) is never run by the loop: it has a body that refuses. */',
      'export function toolBodies(hooks: Partial<ToolHooks>): Record<ToolName, (input: Record<string, unknown>) => Promise<string>> {',
      '  const bodies: Record<string, (input: Record<string, unknown>) => Promise<string>> = {}',
      '  for (const name of Object.keys(TOOL_MANIFEST)) {',
      '    const hook = (TOOL_HOOKS as Readonly<Record<string, ToolHookName | undefined>>)[name]',
      '    const fn = hook ? hooks[hook] : undefined',
      '    bodies[name] = TOOL_STAGES[name as ToolName] !== undefined ? async () => { throw new Error(`${name} is held for approval and is never run by the loop`) } : fn ?? (async () => { throw new Error(`the app has no hook for the tool "${name}"`) })',
      '  }',
      '  return bodies as Record<ToolName, (input: Record<string, unknown>) => Promise<string>>',
      '}',
    )
  }
  const candidates: ImportCandidate[] = [{ module: RUNTIME, name: 'ToolEffect', type: true }]
  const imports = importsUsed(code.toString(), candidates).render()
  return `${header}\n\n${imports}\n\n${code.toString()}\n`
}

// -- Chat's held actions: decisions of kind write, shell and email --------------------------------------------------------------------

type ChatDecisionDef = { name: string; def: { operation: 'write' | 'shell' | 'email' | 'rename'; hook?: string; to_folder?: string; file_property?: string; pending_dir?: string; undo_dir?: string; preview?: 'diff' | 'content'; result?: { lines_ignore_final_newline?: boolean; status: string; timed_out?: string; duration?: string; no_output?: string; untrusted?: boolean; line: string } } }

/** The design's write, shell and email decisions, in the design's order. */
export const chatDecisions = (d: Pick<AppDesign, 'decisions'>): ChatDecisionDef[] =>
  Object.entries(d.decisions ?? {}).flatMap(([name, def]) => (def.operation === 'write' || def.operation === 'shell' || def.operation === 'email' || def.operation === 'rename' ? [{ name, def } as ChatDecisionDef] : []))

export function chatApprovalsFile(d: Pick<AppDesign, 'decisions' | 'tools'>, header: string): string {
  const held = chatDecisions(d)
  const of = (op: string): ChatDecisionDef | undefined => held.find((h) => h.def.operation === op)
  const write = of('write')
  const shell = of('shell')
  const email = of('email')
  const rename = of('rename')
  const pendingDir = held.map((h) => h.def.pending_dir).find((x) => x !== undefined) ?? '.pending-actions'
  const undoDir = write?.def.undo_dir ?? rename?.def.undo_dir ?? '.undo-log'
  const code = new Lines()
  code.push(`/** The decisions that hold an action until a person says yes, and what each one is. */`)
  code.block('export const HELD_ACTIONS = {', () => held.forEach((h) => code.push(`${prop(h.name)}: ${str(h.def.operation)},`)), '} as const')
  code.blank()
  code.push('export type HeldDecision = keyof typeof HELD_ACTIONS', '')
  code.push(`/** Where the held actions are kept, and the undo entries of the ones that were carried out, inside the workspace. */`, `export const PENDING_DIR = ${str(pendingDir)}`)
  if (write || shell || rename) code.push(`export const UNDO_DIR = ${str(undoDir)}`)
  code.push(`export const UNDO_KEEP = 20`, '')
  if (shell || email) {
    code.push('/** What the app supplies to carry out what was approved. */', 'export interface ChatApprovalHooks {')
    if (shell) code.push(`  /** Runs the command in the folder and answers what came out. */`, `  ${prop(shell.def.hook!)}(command: string, cwd: string): Promise<ShellExecutionResult>`)
    if (email) code.push(`  /** Sends the message. */`, `  ${prop(email.def.hook!)}(message: ChatEmail): Promise<unknown>`)
    code.push('}', '')
    if (email) code.push('export interface ChatEmail { to: string; subject: string; body: string; cc?: string; bcc?: string }', '')
  }
  code.push(
    'export interface ChatApprovalPorts {',
    '  fs: FsBackend',
    '  workspace: string',
    ...(shell || email ? ['  hooks: ChatApprovalHooks'] : []),
    ...(shell?.def.result?.untrusted ? ['  /** Whether the output of a command hides instructions (a model\'s judgement): a flagged output is passed on with a warning in front of it. */', '  injection?: (text: string) => Promise<InjectionDetection>'] : []),
    '  now?: () => Date',
    '}',
    '',
    '/** What a person\'s answer did. */',
    "export type HeldAnswer = { status: 'applied'; operation: (typeof HELD_ACTIONS)[HeldDecision]; text: string } | { status: 'declined' } | { status: 'gone' } | { status: 'failed'; error: string } | { status: 'changed'; reason: string }",
    '',
    ...(write ? ['const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? \'\' : \'s\'}`', ''] : []),
    ...(shell?.def.result || email?.def.result
      ? [
          '/** A line of words with `{name}` places filled in. */',
          "const fill = (template: string, values: Record<string, string>): string => template.replace(/\\{(\\w+)\\}/g, (_, name: string) => values[name] ?? '')",
          '',
        ]
      : []),
    ...(shell?.def.result?.duration ? ["const formatDuration = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)", ''] : []),
    ...(shell?.def.result
      ? [
          '/** The words the model reads after a command was carried out, as the design gives them. */',
          'const SHELL_RESULT = {',
          `  status: ${str(shell.def.result.status)},`,
          `  timedOut: ${str(shell.def.result.timed_out ?? '')},`,
          `  duration: ${str(shell.def.result.duration ?? '')},`,
          ...(shell.def.result.no_output !== undefined ? [`  noOutput: ${str(shell.def.result.no_output)},`] : []),
          '}',
          '',
        ]
      : []),
    ...(rename?.def.result ? [`/** The words the model reads after a file was moved. */`, `const RENAME_RESULT = ${str(rename.def.result.line)}`, ''] : []),
    ...(email?.def.result ? [`/** The words the model reads after a message was sent. */`, `const EMAIL_RESULT = ${str(email.def.result.line)}`, ''] : []),
  )
  code.block('export function createChatApprovals(ports: ChatApprovalPorts) {', () => {
    code.push('const { fs, workspace } = ports', 'const now = (): string => (ports.now ?? (() => new Date()))().toISOString()')
    code.push(
      `const inside = async (path: string): Promise<string> => {`,
      '  const resolved = resolveInWorkspace(workspace, path)',
      '  await assertRealPathInWorkspace(fs, workspace, resolved)',
      '  return resolved',
      '}',
    )
    if (write || shell || rename) {
      code.push(
        '/** One undo entry per carried-out action, in Chat\'s own `.undo-log/<id>.json`; the oldest go once there are more than UNDO_KEEP. */',
        'const undoCodec = chatUndoCodec()',
        'const undoLog = fileLogStore(fs, `${workspace}/${UNDO_DIR}`, { retain: UNDO_KEEP, ...undoCodec })',
        'const recordUndo = async (record: LogRecord<unknown>): Promise<void> => {',
        '  try {',
        '    await undoLog.put(record)',
        '  } catch {',
        '    // the action has already happened: a failure to log it must not undo the answer',
        '  }',
        '}',
      )
    }
    code.block('const kinds = {', () => {
      if (write) {
        code.push(
          'write: trustedByConversation(fileWriteKind(fs, workspace, {',
          `  details: (_path, before, after) => ${(write.def.preview ?? 'diff') === 'diff' ? 'formatWriteDiff(before ?? undefined, after)' : 'previewContent(after)'},`,
          '  write: async (resolved, content) => {',
          '    const before = await fs.readTextFile(resolved)',
          '    await fs.writeTextFile(resolved, content)',
          '    ran.previous = before === undefined ? null : looksBinary(before) ? undefined : before',
          '  },',
          '})),',
        )
      }
      if (shell) {
        code.push(
          'shell: trustedByConversation(shellKind(fs, workspace, async (command, cwd) => {',
          '  const before = await workspaceSnapshot(fs, workspace)',
          ...(shell.def.result?.duration ? ['  const startedAt = Date.now()', '  let execution: ShellExecutionResult', '  try {', `    execution = await ports.hooks.${shell.def.hook}(command, cwd)`, '  } finally {', '    ran.durationMs = Date.now() - startedAt', '  }'] : [`  const execution = await ports.hooks.${shell.def.hook}(command, cwd)`]),
          '  try {',
          '    const after = await workspaceSnapshot(fs, workspace)',
          '    ran.shell = shellUndoRecord(command, before, after, now())',
          '  } catch {',
          '    // bookkeeping must not leave the held action behind: a second yes would run the command again',
          '  }',
          '  return execution',
          '})),',
        )
      }
      if (rename) {
        const to = str(rename.def.to_folder!)
        code.push(
          'rename: trustedByConversation({',
          "  parse: (raw) => { const r = raw as Record<string, unknown>; if (typeof r?.path !== 'string') throw new Error('\"path\" must be a string'); return { path: r.path } },",
          '  preview: async (m) => {',
          '    const from = await inside(m.path)',
          '    const text = await fs.readTextFile(from)',
          '    if (text === undefined) throw new Error(`There is no file "${m.path}".`)',
          `    const target = ${to} + '/' + m.path.split('/').pop()!`,
          '    return { basis: { text, exists: (await fs.readTextFile(await inside(target))) !== undefined }, shown: { summary: `Move ${m.path} to ${target}`, details: `Moves "${m.path}" to "${target}".`, reversible: true } }',
          '  },',
          '  apply: async (m) => {',
          '    const from = await inside(m.path)',
          `    const target = ${to} + '/' + m.path.split('/').pop()!`,
          '    const to = await inside(target)',
          '    const content = await fs.readTextFile(from)',
          '    if (content === undefined) throw new NotAppliedError(`There is no file "${m.path}".`)',
          '    if ((await fs.readTextFile(to)) !== undefined) throw new NotAppliedError(`"${target}" already exists: nothing was moved.`)',
          `    await fs.mkdir(await inside(${to}))`,
          '    await fs.writeTextFile(to, content)',
          '    await fs.removeFile(from)',
          '    return { from: m.path, to: target, content }',
          '  },',
          '}),',
        )
      }
      if (email) {
        code.push(
          'email: trustedByConversation({',
          "  parse: (raw) => { const r = raw as Record<string, unknown>; for (const k of ['to', 'subject', 'body']) if (typeof r?.[k] !== 'string') throw new Error(`\"${k}\" must be a string`); return r as unknown as ChatEmail },",
          "  preview: async (m) => ({ basis: null, shown: { summary: `Send an email to ${m.to}`, details: `To: ${m.to}\\nSubject: ${m.subject}\\n${previewContent(m.body)}`, reversible: false } }),",
          `  apply: async (m) => ports.hooks.${email.def.hook}(m),`,
          '}),',
        )
      }
    }, '} satisfies Record<string, ActionKind<any, any>>')
    code.push('// Version 2 records keep the preview a person was shown and its fingerprint: a yes is bound to those, not to the preview of the moment.')
    code.push('const store = fileStore(fs, `${workspace}/${PENDING_DIR}`, { ...chatPendingCodec({ formatVersion: 2 }), claim: \'in_place\' })')
    code.push('const approvals: Approvals = createApprovals({ kinds, store, ...(ports.now ? { now: () => ports.now!().getTime() } : {}) })')
    code.push('')
    code.push('/** Holds a tool call for a person: the pending action is written, and the reason says what would happen. */')
    code.block('const stage: StageCall = async (call, decision) => {', () => {
      code.push('const operation = HELD_ACTIONS[decision as HeldDecision]', 'const input = call.input as Record<string, unknown>')
      if (write) {
        code.block("if (operation === 'write') {", () => {
          code.push(
            "const path = String(input.path ?? '')",
            "let content = String(input.content ?? '')",
            'const resolved = await inside(path) // outside the workspace: refused here, before anything is held',
            '// Model output routinely drops the last newline: keep the end-of-file newline the file already has.',
            'const existing = await fs.readTextFile(resolved)',
            "if (existing !== undefined && existing.endsWith('\\n') && content !== '' && !content.endsWith('\\n')) content += '\\n'",
            "const pending = await approvals.stage('write', { path, content })",
            'return { pendingActionId: pending.id, reason: `Proposes writing to "${path}":\\n${pending.shown.details}` }',
          )
        }, '}')
      }
      if (shell) {
        code.block("if (operation === 'shell') {", () => {
          code.push(
            "const command = String(input.command ?? '')",
            "const cwd = String(input.cwd ?? '.')",
            'await inside(cwd)',
            "const pending = await approvals.stage('shell', { command, cwd })",
            'return { pendingActionId: pending.id, reason: `Proposes running: ${command}\\n  (cwd: ${cwd})` }',
          )
        }, '}')
      }
      if (rename) {
        code.block("if (operation === 'rename') {", () => {
          code.push(
            `const path = String(input[${str(rename.def.file_property ?? 'path')}] ?? '')`,
            'const pending = await approvals.stage(\'rename\', { path })',
            'return { pendingActionId: pending.id, reason: `Proposes moving "${path}": ${pending.shown.details}` }',
          )
        }, '}')
      }
      if (email) {
        code.block("if (operation === 'email') {", () => {
          code.push(
            "const message = { to: String(input.to ?? ''), subject: String(input.subject ?? ''), body: String(input.body ?? ''), ...(typeof input.cc === 'string' ? { cc: input.cc } : {}), ...(typeof input.bcc === 'string' ? { bcc: input.bcc } : {}) }",
            "const pending = await approvals.stage('email', message)",
            'return { pendingActionId: pending.id, reason: `Proposes sending an email to ${message.to}:\\nSubject: ${message.subject}\\n${previewContent(message.body)}` }',
          )
        }, '}')
      }
      code.push('throw new Error(`"${decision}" is not a decision that holds an action`)')
    }, '}')
    code.push('')
    code.push('/** A person\'s answer to a held action: no declines it, yes carries it out. The text is what the loop is told afterwards. */')
    code.block('async function answer(id: string, approved: boolean): Promise<HeldAnswer> {', () => {
      code.push(
        "if (!approved) return (await approvals.reject(id)) ? { status: 'declined' } : { status: 'gone' }",
        '// The record as it was stored when it was shown. `approvals.get` would preview it again, and a yes would then approve something nobody saw.',
        'const pending = await store.get(id)',
        "if (!pending) return { status: 'gone' }",
        ...(write || shell ? ['delete ran.previous', 'delete ran.shell'] : []),
        ...(shell?.def.result?.duration ? ['delete ran.durationMs'] : []),
        'const done = await approvals.approve(id, pending.fingerprint)',
        "if (done.status === 'refused' && done.reason === 'unknown') return { status: 'gone' }",
        "if (done.status === 'refused' && done.reason === 'changed') return { status: 'changed', reason: `What would be done is no longer what you were shown, so nothing was done. Check it and answer again.\\n${done.current?.shown.details ?? done.current?.shown.summary ?? ''}` }",
        "if (done.status !== 'applied') return { status: 'failed', error: done.status === 'refused' ? `the action ${done.reason}` : done.error }",
      )
      if (write) {
        code.block("if (pending.kind === 'write') {", () => {
          code.push(
            'const { path, content } = pending.payload as { path: string; content: string }',
            'await recordUndo(writeUndoRecord(id, path, (ran as { previous?: string | null }).previous, now()))',
            write?.def.result?.lines_ignore_final_newline ? "const lines = content === '' ? 0 : content.replace(/\\n$/, '').split('\\n').length" : "const lines = content.length === 0 ? 0 : content.split('\\n').length",
            "return { status: 'applied', operation: 'write', text: `Wrote \"${path}\" (${plural(lines, 'line')}, ${plural(new TextEncoder().encode(content).length, 'byte')}).` }",
          )
        }, '}')
      }
      if (shell) {
        code.block("if (pending.kind === 'shell') {", () => {
          code.push(
            'const { command } = pending.payload as { command: string }',
            'const run = done.result as ShellExecutionResult',
            'const shellLog = (ran as { shell?: LogRecord<unknown> }).shell',
            'if (shellLog) await recordUndo({ ...shellLog, extra: { appliedActionId: id, ...shellLog.extra } })',
            ...(shell.def.result
              ? [
                  "const timedOut = run.timedOut ? SHELL_RESULT.timedOut : ''",
                  ...(shell.def.result.duration ? ["const duration = (ran as { durationMs?: number }).durationMs === undefined ? '' : SHELL_RESULT.duration.replace('{time}', formatDuration((ran as { durationMs?: number }).durationMs!))"] : ["const duration = ''"]),
                  "const statusLine = fill(SHELL_RESULT.status, { command, exit_code: String(run.exitCode ?? 'n/a'), timed_out: timedOut, duration })",
                  shell.def.result.no_output !== undefined ? 'const output = run.output || SHELL_RESULT.noOutput' : 'const output = run.output',
                  ...(shell.def.result.untrusted ? ['const body = withInjectionWarning(output, (await ports.injection?.(output)) ?? { flagged: false })', "return { status: 'applied', operation: 'shell', text: `${statusLine}\\n${wrapUntrusted(body)}` }"] : ["return { status: 'applied', operation: 'shell', text: `${statusLine}\\n${output}` }"]),
                ]
              : ["return { status: 'applied', operation: 'shell', text: `Ran \\`${command}\\` (exit code ${run.exitCode ?? 'n/a'}${run.timedOut ? ', timed out' : ''}):\\n${run.output}` }"]),
          )
        }, '}')
      }
      if (rename) {
        code.block("if (pending.kind === 'rename') {", () => {
          code.push(
            'const moved = done.result as { from: string; to: string; content: string }',
            '// Chat\'s undo log knows two kinds of record; a move is the shell kind: the file it added goes, the file it removed comes back.',
            "await recordUndo({ actionId: globalThis.crypto.randomUUID(), kind: 'shell', label: `move ${moved.from} to ${moved.to}`, at: now(), status: 'applied', entries: [{ id: moved.to, before: null, after: null, unchecked: true, locator: { change: 'added' } }, { id: moved.from, before: moved.content, after: null, unchecked: true, locator: { change: 'deleted' } }], notUndoable: [], extra: { appliedActionId: id, unsnapshottableChanges: [] } })",
            rename.def.result ? "return { status: 'applied', operation: 'rename', text: RENAME_RESULT.replace('{from}', moved.from).replace('{to}', moved.to) }" : "return { status: 'applied', operation: 'rename', text: `Moved \"${moved.from}\" to \"${moved.to}\".` }",
          )
        }, '}')
      }
      if (email) {
        code.block("if (pending.kind === 'email') {", () => {
          code.push('const { to, subject } = pending.payload as { to: string; subject: string }', email.def.result ? "return { status: 'applied', operation: 'email', text: fill(EMAIL_RESULT, { to, subject }) }" : "return { status: 'applied', operation: 'email', text: `Sent the email \"${subject}\" to ${to}.` }")
        }, '}')
      }
      code.push("return { status: 'failed', error: `\"${pending.kind}\" is not a held action` }")
    }, '}')
    code.push('', 'return { approvals, stage, answer' + (write || shell || rename ? ', undoLog' : '') + ' }')
  }, '}')
  code.blank()
  code.push('export type ChatApprovals = ReturnType<typeof createChatApprovals>')
  // the closure variable the write kind sets while a write is carried out: what was there before
  let text = code.toString()
  if (write || shell) text = text.replace('  const kinds = {', `  /** What the action in progress found: the text a write replaced (null: new; undefined: not text), the undo entry of a shell command${shell?.def.result?.duration ? ', how long it ran' : ''}. */\n  const ran: { previous?: string | null; shell?: LogRecord<unknown>${shell?.def.result?.duration ? '; durationMs?: number' : ''} } = {}\n  const kinds = {`)
  if (write || shell) {
    text += `\n\n/** The undo entry of a write: what was there before (null: the file is new; absent: it was not text and cannot be put back). */
function writeUndoRecord(actionId: string, path: string, previous: string | null | undefined, at: string): LogRecord<unknown> {
  const base = { actionId: globalThis.crypto.randomUUID(), kind: 'write', label: path, at, status: 'applied' as const, extra: { appliedActionId: actionId } }
  return previous === undefined
    ? { ...base, entries: [], notUndoable: [{ id: path, reason: 'existing file is binary, cannot capture its prior content' }] }
    : { ...base, entries: [{ id: path, before: previous, after: null, unchecked: true }], notUndoable: [] }
}
`
  }
  if (shell) {
    text += `
/** The undo entry of a shell command: the files it added, changed and removed, from a look at the workspace before and after. */
function shellUndoRecord(command: string, before: WorkspaceSnapshot, after: WorkspaceSnapshot, at: string): LogRecord<unknown> {
  const base = { actionId: globalThis.crypto.randomUUID(), kind: 'shell', label: command, at, status: 'applied' as const }
  if (before.truncated || after.truncated) return { ...base, entries: [], notUndoable: [{ id: command, reason: before.truncationReason ?? after.truncationReason ?? 'workspace too large to snapshot' }], extra: {} }
  const diff = diffSnapshots(before, after)
  return {
    ...base,
    entries: [
      ...diff.added.map((id) => ({ id, before: null, after: null, unchecked: true, locator: { change: 'added' } })),
      ...diff.modified.map((f) => ({ id: f.path, before: f.previousContent, after: null, unchecked: true, locator: { change: 'modified' } })),
      ...diff.deleted.map((f) => ({ id: f.path, before: f.previousContent, after: null, unchecked: true, locator: { change: 'deleted' } })),
    ],
    notUndoable: [],
    extra: { unsnapshottableChanges: diff.unsnapshottableChanges },
  }
}
`
  }
  const typeNames = ['ActionKind', 'Approvals', 'FsBackend', 'LogRecord', 'ShellExecutionResult', 'WorkspaceSnapshot']
  return assemble(header, text, [
    ...['assertRealPathInWorkspace', 'chatPendingCodec', 'chatUndoCodec', 'createApprovals', 'diffSnapshots', 'fileLogStore', 'fileStore', 'fileWriteKind', 'formatWriteDiff', 'looksBinary', 'previewContent', 'resolveInWorkspace', 'NotAppliedError', 'shellKind', 'trustedByConversation', 'workspaceSnapshot'].map((n) => value(RT, n)),
    ...typeNames.map((n) => type(RT, n)),
    type('./loops.js', 'StageCall'),
    value(RT, 'wrapUntrusted'), value(RT, 'withInjectionWarning'), type(RT, 'InjectionDetection'),
  ])
}

export function chatApprovalsTestFile(d: Pick<AppDesign, 'decisions' | 'tools'>, header: string): string {
  const held = chatDecisions(d)
  const write = held.find((h) => h.def.operation === 'write')
  const shell = held.find((h) => h.def.operation === 'shell')
  const email = held.find((h) => h.def.operation === 'email')
  const rename = held.find((h) => h.def.operation === 'rename')
  const code = new Lines()
  const hooks = [
    shell ? `${prop(shell.def.hook!)}: async (command: string, cwd: string) => { calls.push(['shell', command, cwd]); return { output: 'done', exitCode: 0, timedOut: false } }` : '',
    email ? `${prop(email.def.hook!)}: async (m: { to: string }) => { calls.push(['email', m.to]); return { sent: true } }` : '',
  ].filter(Boolean)
  code.block("describe('held actions', () => {", () => {
    code.push(
      'const calls: unknown[][] = []',
      'const setup = async () => {',
      '  calls.length = 0',
      '  const fs = fakeFs()',
      "  await fs.writeTextFile('/ws/a.txt', 'one\\ntwo\\n')",
      `  const chat = createChatApprovals({ fs, workspace: '/ws'${hooks.length ? `, hooks: { ${hooks.join(', ')} } as never` : ''} })`,
      '  return { fs, chat }',
      '}',
    )
    if (write) {
      const name = str(write.name)
      code.blank()
      code.block("it('a write is held with its diff, written on a yes with an undo entry, and held no more', async () => {", () => {
        code.push(
          'const { fs, chat } = await setup()',
          `const held = await chat.stage({ id: 't1', name: 'write', input: { path: 'a.txt', content: 'one\\nTWO' } } as never, ${name})`,
          "expect(held.reason).toBe('Proposes writing to \"a.txt\":\\n  1  one\\n  2 -two\\n  2 +TWO')",
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('one\\ntwo\\n')",
          "expect(JSON.parse((await fs.readTextFile(`/ws/.pending-actions/${held.pendingActionId}.json`))!)).toMatchObject({ kind: 'write', path: 'a.txt', content: 'one\\nTWO\\n' })",
          'const done = await chat.answer(held.pendingActionId, true)',
          "expect(done).toEqual({ status: 'applied', operation: 'write', text: 'Wrote \"a.txt\" (${write.def.result?.lines_ignore_final_newline ? 2 : 3} lines, 8 bytes).' })".replace('${write.def.result?.lines_ignore_final_newline ? 2 : 3}', write.def.result?.lines_ignore_final_newline ? '2' : '3'),
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('one\\nTWO\\n')",
          'expect((await chat.undoLog.list()).map((r) => r.kind)).toEqual([\'write\'])',
          "expect(await chat.answer(held.pendingActionId, true)).toEqual({ status: 'gone' })",
        )
      }, '})')
      code.blank()
      code.block("it('a yes to a write whose file changed after it was shown writes nothing and shows the change again', async () => {", () => {
        code.push(
          'const { fs, chat } = await setup()',
          `const held = await chat.stage({ id: 't1', name: 'write', input: { path: 'a.txt', content: 'one\\nTWO' } } as never, ${name})`,
          "await fs.writeTextFile('/ws/a.txt', 'someone else was here\\n')",
          "expect(await chat.answer(held.pendingActionId, true)).toMatchObject({ status: 'changed' })",
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('someone else was here\\n')",
          '// a yes to what is now shown carries it out',
          "expect(await chat.answer(held.pendingActionId, true)).toMatchObject({ status: 'applied' })",
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('one\\nTWO\\n')",
        )
      }, '})')
      code.blank()
      code.block("it('a write outside the workspace is refused before anything is held, and a declined write leaves nothing', async () => {", () => {
        code.push(
          'const { fs, chat } = await setup()',
          `await expect(chat.stage({ id: 't1', name: 'write', input: { path: '../x.txt', content: 'x' } } as never, ${name})).rejects.toThrow()`,
          `const held = await chat.stage({ id: 't2', name: 'write', input: { path: 'b.txt', content: 'b' } } as never, ${name})`,
          "expect(await chat.answer(held.pendingActionId, false)).toEqual({ status: 'declined' })",
          "expect(await fs.readTextFile('/ws/b.txt')).toBeUndefined()",
          "expect(await fs.readDir('/ws/.pending-actions')).toEqual([])",
        )
      }, '})')
    }
    if (rename) {
      const name = str(rename.name)
      const prop_ = rename.def.file_property ?? 'path'
      code.blank()
      code.block("it('a file move is held, moves the file only on a yes with an undo entry, and a no changes nothing', async () => {", () => {
        code.push(
          'const { fs, chat } = await setup()',
          `const held = await chat.stage({ id: 't1', name: 'rename', input: { ${prop(prop_)}: 'a.txt' } } as never, ${name})`,
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('one\\ntwo\\n')",
          `expect(await fs.readTextFile(${str(`/ws/${rename.def.to_folder}/a.txt`)})).toBeUndefined()`,
          'const declined = await chat.answer(held.pendingActionId, false)',
          "expect(declined).toEqual({ status: 'declined' })",
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('one\\ntwo\\n')",
          `const again = await chat.stage({ id: 't2', name: 'rename', input: { ${prop(prop_)}: 'a.txt' } } as never, ${name})`,
          'expect(await chat.answer(again.pendingActionId, true)).toMatchObject({ status: \'applied\', operation: \'rename\' })',
          "expect(await fs.readTextFile('/ws/a.txt')).toBeUndefined()",
          `expect(await fs.readTextFile(${str(`/ws/${rename.def.to_folder}/a.txt`)})).toBe('one\\ntwo\\n')`,
          "expect((await chat.undoLog.list()).map((r) => r.kind)).toEqual(['shell'])",
          "expect(await chat.answer(again.pendingActionId, true)).toEqual({ status: 'gone' })",
          `await expect(chat.stage({ id: 't3', name: 'rename', input: { ${prop(prop_)}: '../x.txt' } } as never, ${name})).rejects.toThrow()`,
        )
      }, '})')
      code.blank()
      code.block("it('a yes to a move of a file that changed after it was shown moves nothing', async () => {", () => {
        code.push(
          'const { fs, chat } = await setup()',
          `const held = await chat.stage({ id: 't1', name: 'rename', input: { ${prop(prop_)}: 'a.txt' } } as never, ${name})`,
          "await fs.writeTextFile('/ws/a.txt', 'someone else was here\\n')",
          "expect(await chat.answer(held.pendingActionId, true)).toMatchObject({ status: 'changed' })",
          "expect(await fs.readTextFile('/ws/a.txt')).toBe('someone else was here\\n')",
          "expect(await chat.answer(held.pendingActionId, true)).toMatchObject({ status: 'applied' })",
        )
      }, '})')
    }
    if (shell) {
      code.blank()
      code.block("it('a shell command is held, and the app\\'s hook runs it only on a yes', async () => {", () => {
        code.push(
          'const { chat } = await setup()',
          `const held = await chat.stage({ id: 't1', name: 'shell', input: { command: 'ls', cwd: '.' } } as never, ${str(shell.name)})`,
          "expect(held.reason).toBe('Proposes running: ls\\n  (cwd: .)')",
          'expect(calls).toEqual([])',
          "const done = await chat.answer(held.pendingActionId, true)",
          "expect(done).toMatchObject({ status: 'applied', operation: 'shell' })",
          "expect(calls).toEqual([['shell', 'ls', '/ws']])",
        )
      }, '})')
    }
    if (email) {
      code.blank()
      code.block("it('an email is held, and the app\\'s hook sends it only on a yes', async () => {", () => {
        code.push(
          'const { chat } = await setup()',
          `const held = await chat.stage({ id: 't1', name: 'email', input: { to: 'a@b.c', subject: 'Hi', body: 'Hello' } } as never, ${str(email.name)})`,
          "expect(held.reason).toBe('Proposes sending an email to a@b.c:\\nSubject: Hi\\nHello')",
          'expect(calls).toEqual([])',
          "expect(await chat.answer(held.pendingActionId, true)).toMatchObject({ status: 'applied', operation: 'email' })",
          "expect(calls).toEqual([['email', 'a@b.c']])",
        )
      }, '})')
    }
  }, '})')
  return assemble(header, code.toString(), [value('../src/chat-approvals.js', 'createChatApprovals'), value(KIT, 'fakeFs'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it')])
}

/** The files of a design's held actions; none for a design without. */
export function chatApprovalFiles(d: Pick<AppDesign, 'decisions' | 'tools'>, header: string): SectionFile[] {
  if (chatDecisions(d).length === 0) return []
  return [
    { path: 'src/chat-approvals.ts', content: chatApprovalsFile(d, header) },
    { path: 'test/chat-approvals.test.ts', content: chatApprovalsTestFile(d, header) },
  ]
}
