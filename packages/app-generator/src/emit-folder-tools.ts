// What a design's tools with a `folder` become: src/folder-tools.ts, the bodies of the tools that list or read the files of a folder
// setting (the names are checked, a missing file is told to the model, a judge may mark what was read). Nothing is written for a design
// without such a tool.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, lit, type, value } from './section-support.js'
import { prop, str } from './text.js'

/** A template literal for words that have `{name}` places in them. */
const template = (text: string, place: (name: string) => string): string => '`' + text.replace(/[`\\]|\$\{/g, '\\$&').replace(/\{(\w+)\}/g, (_m, k: string) => place(k)) + '`'

type Tools = NonNullable<AppDesign['tools']>

/** The names of the tools of the design whose body the generator writes. */
export const folderToolNames = (d: Pick<AppDesign, 'tools'>): string[] => Object.entries(d.tools ?? {}).flatMap(([n, t]) => (t.folder ? [n] : []))

export function folderToolsFile(d: Pick<AppDesign, 'tools' | 'identity'>, header: string): string {
  const tools: Tools = d.tools ?? {}
  const names = folderToolNames(d)
  const judged = names.some((n) => tools[n]!.folder!.annotate)
  const lines: string[] = [
    '/** What the folder tools need: the settings, the files, and (for a tool whose judge marks what it read) the model behind the cap. */',
    'export interface FolderToolDeps {',
    '  config: Config',
    '  fs: FsBackend',
    ...(judged ? ['  model: () => Promise<Model>'] : []),
    '}',
    '',
    '/** A plain file name: no folders, no leading dot. */',
    'const plainName = (value: unknown): string => {',
    "  const name = typeof value === 'string' ? value.trim() : ''",
    "  if (!name || name.includes('/') || name.includes('\\\\') || name.startsWith('.')) throw new AppActionError(`\"${String(value)}\" is not a file name.`)",
    '  return name',
    '}',
    '',
    'export function createFolderTools(deps: FolderToolDeps) {',
    '  const folder = (setting: keyof Config & string): string => {',
    '    const root = deps.config[setting]',
    `    if (typeof root !== 'string' || !root) throw new AppActionError(\`No folder is set. Run: ${d.identity.id} config set \${setting} <path>\`)`,
    "    return root.replace(/\\/+$/, '') || '/'",
    '  }',
    '  return {',
  ]
  for (const n of names) {
    const f = tools[n]!.folder!
    if (f.operation === 'list') {
      lines.push(
        `    ${prop(n)}: async (): Promise<string> => {`,
        `      const skip = new Set<string>(${lit(f.skip ?? [])})`,
        `      const names = (await deps.fs.readDir(folder(${str(f.setting)}))).filter((n) => !n.startsWith('.') && !skip.has(n)).sort()`,
        `      return names.length ? names.join('\\n') : ${str(f.empty ?? '(none)')}`,
        '    },',
      )
    } else {
      const a = f.annotate
      lines.push(
        `    ${prop(n)}: async (input: Record<string, unknown>): Promise<string> => {`,
        `      const name = plainName(input[${str(f.name_input!)}])`,
        `      const text = await deps.fs.readTextFile(\`\${folder(${str(f.setting)})}/\${name}\`)`,
        `      if (text === undefined) throw new AppActionError(${template(f.missing ?? 'There is no file {name}.', () => '${name}')})`,
      )
      if (a) {
        const fill = template(a.line, (k) => `\${String(verdict.${k})}`)
        lines.push(
          `      const verdict = await createJudges({ llm: (await deps.model()).llm }).${prop(a.judge)}(text)`,
          `      return verdict.${a.when} ? ${fill} + '\\n' + text : text`,
        )
      } else lines.push('      return text')
      lines.push('    },')
    }
  }
  lines.push('  }', '}')
  return assemble(header, lines.join('\n'), [
    value(RT, 'AppActionError'),
    type(RT, 'FsBackend'),
    ...(judged ? [value('./judges.js', 'createJudges'), type('./model.js', 'Model')] : []),
    type('./settings.js', 'Config'),
  ])
}
