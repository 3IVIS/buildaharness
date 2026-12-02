// An action the design declares `custom_actions`: the body is written by hand. The generator writes a stub that typechecks, is wired
// into the app and the command line like any action, and fails with a clear message until the person writes it. The file is theirs:
// the generator writes it once, into a new project, and never again (it never overwrites anything).
import type { DesignCustomAction } from '@buildaharness/flow-spec/design'
import type { ActionCode, InputProp, ReturnedKey } from './flow.js'
import { Lines, camel, importsUsed, oneLine, pascal, prop, str, type ImportCandidate } from './text.js'

type Scalar = { type: 'string' | 'boolean' | 'number' | 'integer'; enum?: string[] }

const tsOf = (p: Scalar): string => (p.enum ? p.enum.map(str).join(' | ') : p.type === 'integer' ? 'number' : p.type)
const zodOf = (p: Scalar): string => (p.enum ? `z.enum([${p.enum.map(str).join(', ')}])` : p.type === 'integer' ? 'z.number().int()' : `z.${p.type}()`)

export function compileCustom(name: string, action: DesignCustomAction, header: string): ActionCode {
  const Pascal = pascal(name)
  const inputs = action.input.properties as Record<string, Scalar & { description?: string }>
  const outputs = action.output.properties as Record<string, Scalar & { description?: string }>
  const inputRequired = new Set(action.input.required ?? [])
  const outputRequired = new Set(action.output.required ?? [])
  const stop = action.stop ?? 'none'

  const code = new Lines()
  const fields = Object.entries(inputs).map(([k, p]) => `${prop(k)}: ${zodOf(p)}${inputRequired.has(k) ? '' : '.optional()'}`)
  code.push(`const Input = ${fields.length ? `z.object({ ${fields.join(', ')} }).strict()` : 'z.object({}).strict()'}`, '')
  code.block(`export interface ${Pascal}Deps {`, () => code.push('/** The settings, as set. */', 'config: Config', '/** The files of this machine. */', 'fs: FsBackend'))
  code.blank()
  code.push(`/** What the action gives back: \`custom_actions.${name}.output\` of the design. */`)
  const result = Object.entries(outputs).map(([k, p]) => `${prop(k)}${outputRequired.has(k) ? '' : '?'}: ${tsOf(p)}`)
  if (result.length) code.block(`export interface ${Pascal}Result {`, () => code.push(...result))
  else code.push(`export type ${Pascal}Result = Record<string, never>`)
  code.blank()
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

  const candidates: ImportCandidate[] = [
    { module: 'zod', name: 'z' },
    { module: '@buildaharness/runtime', name: 'ActionSpec', type: true },
    { module: '@buildaharness/runtime', name: 'AppActionError' },
    { module: '@buildaharness/runtime', name: 'FsBackend', type: true },
    { module: '../settings.js', name: 'Config', type: true },
  ]
  const returns: ReturnedKey[] = Object.entries(outputs).map(([key, p]) => ({ key, ts: tsOf(p), role: 'customOutput', optional: !outputRequired.has(key) }))
  return {
    name,
    description: action.description,
    stop,
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, p]) => [k, { type: p.type, ...(p.enum ? { enum: p.enum } : {}), ...(p.description ? { description: p.description } : {}) } satisfies InputProp])),
    custom: true,
    file: `actions/${name}.ts`,
    fn: camel(name),
    Pascal,
    deps: [
      { key: 'config', type: 'Config' },
      { key: 'fs', type: 'FsBackend' },
    ],
    returns,
    text: `${header}\n\n${importsUsed(code.toString(), candidates).render()}\n\n${code.toString()}\n`,
  }
}
