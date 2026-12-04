// An action the design declares `custom_actions`: the body is written by hand. The generator writes a stub that typechecks, is wired
// into the app and the command line like any action, and fails with a clear message until the person writes it. The file is theirs:
// the generator writes it once, into a new project, and never again (it never overwrites anything).
import type { AppDesign, DesignCustomAction } from '@buildaharness/flow-spec/design'
import { wiresTexts } from './emit-write-parts.js'
import type { ActionCode, InputProp, ReturnedKey } from './flow.js'
import { Lines, camel, importsUsed, oneLine, pascal, prop, str, type ImportCandidate } from './text.js'

type Scalar = { type: 'string' | 'boolean' | 'number' | 'integer'; enum?: string[] }

const tsOf = (p: Scalar): string => (p.enum ? p.enum.map(str).join(' | ') : p.type === 'integer' ? 'number' : p.type)
const zodOf = (p: Scalar): string => (p.enum ? `z.enum([${p.enum.map(str).join(', ')}])` : p.type === 'integer' ? 'z.number().int()' : `z.${p.type}()`)

/** The statements of a generated body (`custom_actions.<name>.body`): over the texts service and the claims of the design. */
const BODIES: Record<NonNullable<DesignCustomAction['body']>, { lines: string[]; what: string }> = {
  text_create: { what: 'Create a text and save its first version.', lines: ['const id = await deps.texts.create(input.title, input.markdown)', "await deps.texts.saveVersion(id, 'Created')", 'return { id }'] },
  text_save: { what: 'Replace the text and save a version.', lines: ['await deps.texts.updateText(input.article, input.markdown)', 'await deps.texts.saveVersion(input.article, input.label)', 'return { version: (await deps.texts.get(input.article)).snapshots.length }'] },
  text_undo: { what: 'Restore the version before the latest one, as a new version. With nothing earlier the answer is version 0 and nothing changes.', lines: ['const bundle = await deps.texts.get(input.article)', 'if (bundle.snapshots.length < 2) return { version: 0 }', 'return { version: (await deps.texts.restore(input.article, bundle.snapshots.length - 2)).snapshots.length }'] },
  text_versions: { what: 'List the saved versions, one a line.', lines: ['const rows = await deps.texts.history(input.article)', "return { lines: rows.map((r) => `v${r.index + 1} ${r.kind} ${r.label ?? ''}`.trim()).join('\\n') || '(no versions)' }"] },
  text_comments: { what: 'List the comments, one a line, and whether each is still anchored.', lines: ['const bundle = await deps.texts.get(input.article)', "return { lines: bundle.meta.comments.map((c) => `${c.id} [${c.state}] ${c.outdated ? 'detached' : 'anchored'} \"${c.span?.quote ?? ''}\": ${c.text}`).join('\\n') || '(no comments)' }"] },
  text_comment: { what: 'Comment on a quoted span of the text.', lines: ['const bundle = await deps.texts.get(input.article)', 'const start = bundle.markdown.indexOf(input.quote)', "if (start < 0) throw new AppActionError('The quoted words are not in the text.')", 'const added = await deps.texts.addComment(input.article, { start, end: start + input.quote.length }, input.text)', 'if (!added.ok) throw new AppActionError(added.reason)', 'return { id: added.comment.id }'] },
  claim_add: { what: 'Add a claim with the source passage it cites.', lines: ['return { id: await deps.claims.add(input.article, input.claim, input.passage) }'] },
  claim_check: { what: 'Check every claim against its passage, one a line.', lines: ["return { lines: (await deps.claims.check(input.article)).map((c) => c.line).join('\\n') || '(no claims)' }"] },
}

export function compileCustom(name: string, action: DesignCustomAction, header: string, d?: AppDesign): ActionCode {
  const Pascal = pascal(name)
  const inputs = action.input.properties as Record<string, Scalar & { description?: string }>
  const outputs = action.output.properties as Record<string, Scalar & { description?: string }>
  const inputRequired = new Set(action.input.required ?? [])
  const outputRequired = new Set(action.output.required ?? [])
  const stop = action.stop ?? 'none'

  const code = new Lines()
  const fields = Object.entries(inputs).map(([k, p]) => `${prop(k)}: ${zodOf(p)}${inputRequired.has(k) ? '' : '.optional()'}`)
  code.push(`const Input = ${fields.length ? `z.object({ ${fields.join(', ')} }).strict()` : 'z.object({}).strict()'}`, '')
  const wantsTexts = d !== undefined && wiresTexts(d as AppDesign)
  const wantsClaims = action.body === 'claim_add' || action.body === 'claim_check'
  code.block(`export interface ${Pascal}Deps {`, () => {
    code.push('/** The settings, as set. */', 'config: Config', '/** The files of this machine. */', 'fs: FsBackend')
    if (wantsTexts) code.push("/** The texts of the design (`texts`): create, read, change, comment, save, restore. */", 'texts: Texts')
    if (wantsClaims) code.push("/** The claims of the design (`claims`). */", 'claims: Claims')
  })
  code.blank()
  code.push(`/** What the action gives back: \`custom_actions.${name}.output\` of the design. */`)
  const result = Object.entries(outputs).map(([k, p]) => `${prop(k)}${outputRequired.has(k) ? '' : '?'}: ${tsOf(p)}`)
  if (result.length) code.block(`export interface ${Pascal}Result {`, () => code.push(...result))
  else code.push(`export type ${Pascal}Result = Record<string, never>`)
  code.blank()
  if (action.body) {
    const body = BODIES[action.body]
    code.push(`/** ${oneLine(action.description)} ${body.what} Written by the generator from \`custom_actions.${name}.body\`: ${action.body}. */`)
    code.block(`export function ${camel(name)}(deps: ${Pascal}Deps): ActionSpec<z.infer<typeof Input>, ${Pascal}Result> {`, () => {
      code.block('return {', () => {
        code.push('input: Input,', `stop: ${str(stop)},`, 'takesMessages: false,')
        code.block('async run(input) {', () => code.push(...body.lines), '},')
      })
    })
  } else {
  code.push(
    `/** ${oneLine(action.description)} */`,
    '/**',
    ` * YOURS TO WRITE. The design declares this action (custom_actions.${name}): its name, what it takes and what it gives. The generator`,
    ' * wrote this stub once and never touches this file again. Replace the body of `run` with the real work and return what the',
    ' * design promises. Until then the action fails with a message that says so.',
    ' */',
  )
  code.block(`export function ${camel(name)}(_deps: ${Pascal}Deps): ActionSpec<z.infer<typeof Input>, ${Pascal}Result> {`, () => {
    code.block('return {', () => {
      code.push('input: Input,', `stop: ${str(stop)},`, 'takesMessages: false,')
      code.block('async run(_input) {', () => code.push(`throw new AppActionError(${str(`The action "${name}" is not written yet. Write it in src/actions/${name}.ts.`)})`), '},')
    })
  })
  }

  const candidates: ImportCandidate[] = [
    { module: 'zod', name: 'z' },
    { module: '@buildaharness/runtime', name: 'ActionSpec', type: true },
    { module: '@buildaharness/runtime', name: 'AppActionError' },
    { module: '@buildaharness/runtime', name: 'FsBackend', type: true },
    { module: '../settings.js', name: 'Config', type: true },
    { module: '../texts.js', name: 'Texts', type: true },
    { module: '../claims.js', name: 'Claims', type: true },
  ]
  const returns: ReturnedKey[] = Object.entries(outputs).map(([key, p]) => ({ key, ts: tsOf(p), role: 'customOutput', optional: !outputRequired.has(key) }))
  return {
    name,
    description: action.description,
    stop,
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, p]) => [k, { type: p.type, ...(p.enum ? { enum: p.enum } : {}), ...(p.description ? { description: p.description } : {}) } satisfies InputProp])),
    ...(action.body ? {} : { custom: true as const }),
    file: `actions/${name}.ts`,
    fn: camel(name),
    Pascal,
    deps: [
      { key: 'config', type: 'Config' },
      { key: 'fs', type: 'FsBackend' },
      ...(wantsTexts ? [{ key: 'texts', type: 'Texts' }] : []),
      ...(wantsClaims ? [{ key: 'claims', type: 'Claims' }] : []),
    ],
    returns,
    text: `${header}\n\n${importsUsed(code.toString(), candidates).render()}\n\n${code.toString()}\n`,
  }
}
