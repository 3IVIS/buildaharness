// An action the design declares `custom_actions`: the body is written by hand. The generator writes a stub that typechecks, is wired
// into the app and the command line like any action, and fails with a clear message until the person writes it. The file is theirs:
// the generator writes it once, into a new project, and never again (it never overwrites anything).
import { posix } from 'node:path'
import type { AppDesign, DesignCustomAction } from '@buildaharness/flow-spec/design'
import { wiresTexts } from './emit-write-parts.js'
import { COMMENT_LINE, EMPTY_LINES, VERSION_LINE } from './outcome-strings.js'
import type { ActionCode, InputProp, ReturnedKey } from './flow.js'
import { Lines, camel, importsUsed, oneLine, pascal, prop, str, type ImportCandidate } from './text.js'

type Scalar = { type: 'string' | 'boolean' | 'number' | 'integer'; enum?: string[] }

const tsOf = (p: Scalar): string => (p.enum ? p.enum.map(str).join(' | ') : p.type === 'integer' ? 'number' : p.type)
const zodOf = (p: Scalar): string => (p.enum ? `z.enum([${p.enum.map(str).join(', ')}])` : p.type === 'integer' ? 'z.number().int()' : `z.${p.type}()`)

/** The first statements of the per-section bodies: the text, and how to find one section of any version of it by its heading. */
const SECTION_WORDING = [
  'const bundle = await deps.texts.get(input.article)',
  'const headingOf = (markdown: string) => parseHeadings(markdown).find((s) => s.level > 0 && s.heading === input.heading)',
  'const wording = (markdown: string): string | undefined => {',
  '  const found = headingOf(markdown)',
  '  return found ? markdown.slice(found.start, found.end).trim() : undefined',
  '}',
]

/** The statements of a generated body (`custom_actions.<name>.body`): over the texts service and the claims of the design. */
const BODIES: Record<NonNullable<DesignCustomAction['body']>, { lines: string[]; what: string }> = {
  text_create: { what: 'Create a text and save its first version.', lines: ['const id = await deps.texts.create(input.title, input.markdown)', "await deps.texts.saveVersion(id, 'Created')", 'return { id }'] },
  text_save: { what: 'Replace the text and save a version.', lines: ['await deps.texts.updateText(input.article, input.markdown)', 'await deps.texts.saveVersion(input.article, input.label)', 'return { version: (await deps.texts.get(input.article)).snapshots.length }'] },
  text_undo: { what: 'Restore the version before the latest one, as a new version. With nothing earlier the answer is version 0 and nothing changes.', lines: ['const bundle = await deps.texts.get(input.article)', 'if (bundle.snapshots.length < 2) return { version: 0 }', 'return { version: (await deps.texts.restore(input.article, bundle.snapshots.length - 2)).snapshots.length }'] },
  text_versions: { what: 'List the saved versions, one a line.', lines: ['const rows = await deps.texts.history(input.article)', `return { lines: rows.map((r) => ${VERSION_LINE}).join('\\n') || ${str(EMPTY_LINES.versions)} }`] },
  text_comments: { what: 'List the comments, one a line, and whether each is still anchored.', lines: ['const bundle = await deps.texts.get(input.article)', `return { lines: bundle.meta.comments.map((c) => ${COMMENT_LINE}).join('\\n') || ${str(EMPTY_LINES.comments)} }`] },
  text_comment: { what: 'Comment on a quoted span of the text.', lines: ['const bundle = await deps.texts.get(input.article)', 'const start = bundle.markdown.indexOf(input.quote)', "if (start < 0) throw new AppActionError('The quoted words are not in the text.')", 'const added = await deps.texts.addComment(input.article, { start, end: start + input.quote.length }, input.text)', 'if (!added.ok) throw new AppActionError(added.reason)', 'return { id: added.comment.id }'] },
  claim_add: { what: 'Add a claim with the source passage it cites.', lines: ['return { id: await deps.claims.add(input.article, input.claim, input.passage) }'] },
  claim_check: { what: 'Check every claim against its passage, one a line.', lines: [`return { lines: (await deps.claims.check(input.article)).map((c) => c.line).join('\\n') || ${str(EMPTY_LINES.claims)} }`] },
  text_suggest: { what: 'Ask the model to reword the text for an instruction. The answer is held as a pending suggestion (its id is the answer); nothing changes until `text_accept`.', lines: ['const made = await deps.edits.suggest(input.article, input.instruction)', 'if (!made.ok) throw new AppActionError(made.reason)', 'return { id: made.id }'] },
  text_accept: { what: 'Apply a pending suggestion. A suggestion that is no longer pending (its passage changed, or it was answered) is refused.', lines: ['const accepted = await deps.texts.accept(input.article, input.suggestion)', 'if (!accepted.ok) throw new AppActionError(accepted.reason)', "return { status: 'applied' }"] },
  text_reject: { what: 'Reject a pending suggestion: nothing changes.', lines: ['const rejected = await deps.texts.reject(input.article, input.suggestion)', 'if (!rejected.ok) throw new AppActionError(rejected.reason)', "return { status: 'rejected' }"] },
  text_section_versions: { what: 'List the saved versions in which one section read differently from the version after it, newest first. The versions are the whole text\'s (`v3` is the same snapshot as in `text_versions`).', lines: [...SECTION_WORDING, 'let last = wording(bundle.markdown)', "if (last === undefined) throw new AppActionError(`There is no section \"${input.heading}\".`)", 'const rows: string[] = []', 'for (let i = bundle.snapshots.length - 1; i >= 0; i--) {', '  const snapshot = bundle.snapshots[i]!', '  const text = wording(snapshot.markdown)', '  if (text === last) continue', "  rows.push(`v${i + 1} ${snapshot.kind} ${snapshot.label ?? ''}`.trim() + (text === undefined ? ' (section not there)' : ''))", '  last = text', '}', `return { lines: rows.join('\\n') || ${str(EMPTY_LINES.sectionVersions)} }`] },
  text_section_undo: { what: 'Put one section back to its wording in the newest earlier version that read differently, as a new version of the whole text. With no earlier wording the answer is version 0 and nothing changes.', lines: [...SECTION_WORDING, 'const now = headingOf(bundle.markdown)', "if (!now) throw new AppActionError(`There is no section \"${input.heading}\".`)", 'const current = bundle.markdown.slice(now.start, now.end)', 'let earlier: string | undefined', 'for (let i = bundle.snapshots.length - 1; i >= 0 && earlier === undefined; i--) {', '  const text = wording(bundle.snapshots[i]!.markdown)', '  if (text !== undefined && text !== current.trim()) earlier = text', '}', 'if (earlier === undefined) return { version: 0 }', 'await deps.texts.updateText(input.article, bundle.markdown.slice(0, now.start) + earlier + current.slice(current.trimEnd().length) + bundle.markdown.slice(now.end))', 'await deps.texts.saveVersion(input.article, `Section restored: ${input.heading}`)', 'return { version: (await deps.texts.get(input.article)).snapshots.length }'] },
}

/** The import of an app module from a file of `src/actions/`. */
export const customModuleImport = (path: string): string => {
  const rel = posix.relative('src/actions', path).replace(/\.ts$/, '.js')
  return rel.startsWith('.') ? rel : `./${rel}`
}

/** The TypeScript types of what a custom action takes and gives, as the design declares them. */
export function customIo(action: DesignCustomAction): { input: string; output: string } {
  const of = (o: DesignCustomAction['input']): string => {
    const required = new Set(o.required ?? [])
    const fields = Object.entries(o.properties as Record<string, Scalar>).map(([k, p]) => `${prop(k)}${required.has(k) ? '' : '?'}: ${tsOf(p)}`)
    return `{ ${fields.join('; ')} }`.replace('{  }', '{}')
  }
  return { input: of(action.input), output: of(action.output) }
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
  const wantsEdits = action.body === 'text_suggest'
  code.block(`export interface ${Pascal}Deps {`, () => {
    code.push('/** The settings, as set. */', 'config: Config', '/** The files of this machine. */', 'fs: FsBackend')
    if (wantsTexts) code.push("/** The texts of the design (`texts`): create, read, change, comment, save, restore. */", 'texts: Texts')
    if (wantsClaims) code.push("/** The claims of the design (`claims`). */", 'claims: Claims')
    if (wantsEdits) code.push('/** The model proposes an edit for an instruction (`ask_and_apply.system`). */', 'edits: ReturnType<typeof createEditSuggester>')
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
        code.block('async run(input) {', () => code.push(...body.lines.map((l) => l.replaceAll('input.article', `input.${d?.texts?.name ?? 'article'}`))), '},')
      })
    })
  } else if (action.fn) {
    code.push(`/** ${oneLine(action.description)} Runs \`${action.fn.export}\` of the module "${action.fn.module}" (custom_actions.${name}.fn). */`)
    code.block(`export function ${camel(name)}(_deps: ${Pascal}Deps): ActionSpec<z.infer<typeof Input>, ${Pascal}Result> {`, () => {
      code.block('return {', () => {
        code.push('input: Input,', `stop: ${str(stop)},`, 'takesMessages: false,')
        code.block('async run(input) {', () => code.push(`return await appModule.${action.fn!.export}(input)`), '},')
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
    { module: '../ask-and-apply.js', name: 'createEditSuggester', type: true },
    { module: '@buildaharness/runtime', name: 'parseHeadings' },
  ]
  // a namespace import, so the module's export may have the action's own name
  const fnImport = action.fn && d?.app_modules?.[action.fn.module] ? `\nimport * as appModule from ${str(customModuleImport(d.app_modules[action.fn.module]!.path))}` : ''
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
      ...(wantsEdits ? [{ key: 'edits', type: 'ReturnType<typeof createEditSuggester>' }] : []),
    ],
    returns,
    text: `${header}\n\n${importsUsed(code.toString(), candidates).render()}${fnImport}\n\n${code.toString()}\n`,
  }
}
