// From a design to the files of a project, in memory. Nothing here touches the disk, so a design that is refused leaves nothing
// behind. The same design and the same generator version give the same bytes: no clock, no random, no machine paths.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { validateDesign, type PartCatalogue } from '@buildaharness/flow-spec/design'
import { parseCase } from '@buildaharness/runtime/testkit'
import { approvalsFile, appFile, identityFile, judgementFile, modelFile, moveFile, portsFile, settingsFile } from './emit-core.js'
import { compileCustom } from './emit-custom.js'
import { featuresFile } from './emit-features.js'
import { mailboxesFile, mailboxPorts } from './emit-mailbox.js'
import { mailDecisionsFile } from './emit-mail-decisions.js'
import { toolsFile } from './emit-tools.js'
import { loopFiles } from './emit-loops.js'
import { memoryFiles } from './emit-memory.js'
import { planFiles } from './emit-plans.js'
import { goalFiles } from './emit-goals.js'
import { textsFiles } from './emit-write.js'
import { turnFiles } from './emit-turn.js'
import { chatApprovalFiles } from './emit-tools.js'
import { harnessFiles } from './emit-harness.js'
import { commandFiles } from './emit-commands.js'
import { cliFile, indexFile, mainFile, renderFile } from './emit-cli.js'
import { gitignore, headerFor, packageJson, readme, tsconfig, tsconfigBuild, vitestConfig } from './emit-project.js'
import { appTestFile, casesTestFile, cliTestFile } from './emit-tests.js'
import { compileAction, type ActionCode } from './flow.js'
import { GeneratorError, buildModel, refuseWhatCannotBeGenerated, type Issue } from './model.js'
import { missingTemplates } from './templates.js'
import { kebab } from './text.js'

export interface GeneratedFile {
  /** Relative to the project folder, with `/`. */
  path: string
  content: string
  /** A stub of an action the person writes (`custom_actions`): written once, never overwritten, and reported by `--check` as present or not. */
  yours?: true
}

/** A behaviour case file of the design: its name and its text. */
export interface CaseFile {
  name: string
  text: string
}

export interface GenerateOptions {
  /** The design's behaviour cases (the files of its `cases` folder). Required when the design names a folder of cases. */
  cases?: readonly CaseFile[]
  /** The folders that were searched for the cases, to say so when there are none. */
  casesLookedIn?: readonly string[]
  /** The part descriptions to check the design against. Default: the ones shipped with the generator (`parts.json`). */
  catalogue?: PartCatalogue
}

let shipped: PartCatalogue | undefined

/**
 * The part descriptions the generator ships with: `parts.json` next to `dist`, a copy of `packages/nodes/parts.json` (a test holds
 * the two equal; `npm run sync:parts` refreshes it). The generator needs only this manifest, not the nodes package.
 */
export function loadCatalogue(): PartCatalogue {
  if (!shipped) {
    const path = fileURLToPath(new URL('../parts.json', import.meta.url))
    shipped = JSON.parse(readFileSync(path, 'utf8')) as PartCatalogue
  }
  return shipped
}

const SECRET_PATTERNS = [/\bsk-[A-Za-z0-9_-]{16,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/, /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/]

const CASE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/

function checkCases(m: ReturnType<typeof buildModel>, cases: readonly CaseFile[]): Issue[] {
  const issues: Issue[] = []
  const names = new Set<string>()
  for (const c of cases) {
    const at = `cases/${c.name}`
    if (!CASE_FILE.test(c.name)) {
      issues.push({ path: at, message: 'is not a plain file name ending in .json' })
      continue
    }
    if (names.has(c.name)) issues.push({ path: at, message: 'is given twice' })
    names.add(c.name)
    try {
      const parsed = parseCase(c.text)
      parsed.steps.forEach((step, i) => {
        if ('run' in step && !m.d.actions[step.run] && !m.d.custom_actions?.[step.run]) issues.push({ path: `${at}.steps[${i}].run`, message: `"${step.run}" is not an action of the design` })
        if ('decide' in step && !m.hasDecisions) issues.push({ path: `${at}.steps[${i}].decide`, message: 'the design has no decision to answer' })
      })
    } catch (e) {
      issues.push({ path: at, message: e instanceof Error ? e.message : String(e) })
    }
  }
  return issues
}

/**
 * The files of the project for `design`. Throws `GeneratorError` (every problem, each with its design path) when the design is not
 * valid, or is valid but has something this generator cannot write.
 */
export function generateProject(design: unknown, options: GenerateOptions = {}): GeneratedFile[] {
  const catalogue = options.catalogue ?? loadCatalogue()
  const result = validateDesign(design, catalogue)
  if (!result.ok) throw new GeneratorError('The design is not valid:', result.issues)
  const noTemplate = missingTemplates(result.design, catalogue)
  if (noTemplate.length) throw new GeneratorError('The design cannot be generated:', noTemplate)
  const m = buildModel(result.design)
  refuseWhatCannotBeGenerated(m)

  const d = m.d
  const cases = options.cases ?? []
  if (d.cases && cases.length === 0) {
    throw new GeneratorError('The design names a folder of cases, and none were found:', [{ path: 'cases', message: `${JSON.stringify(d.cases)} holds no .json case files${options.casesLookedIn?.length ? `; looked in ${options.casesLookedIn.join(' and ')}` : ''}. Add the cases, or remove "cases" from the design.` }])
  }
  const caseIssues = checkCases(m, cases)
  if (caseIssues.length) throw new GeneratorError('The design\'s cases cannot be used:', caseIssues)

  const id = d.identity.id
  const header = headerFor(id)
  const designText = `${JSON.stringify(design, null, 2)}\n`
  const designSha = createHash('sha256').update(designText).digest('hex')

  const actions: ActionCode[] = [
    ...Object.entries(d.actions).map(([name, action]) => compileAction(m, name, action, header)),
    ...Object.entries(d.custom_actions ?? {}).map(([name, action]) => compileCustom(name, action, header)),
  ]
  const files: GeneratedFile[] = []
  const add = (path: string, content: string): void => void files.push({ path, content })

  add('package.json', packageJson(m, designSha))
  add('tsconfig.json', tsconfig(id))
  add('tsconfig.build.json', tsconfigBuild(id))
  add('vitest.config.ts', vitestConfig(header))
  add('.gitignore', gitignore(id))
  add('README.md', readme(m, actions, cases.length))
  add(`design/${id}.app.json`, designText)
  for (const c of cases) add(`cases/${c.name}`, c.text.endsWith('\n') ? c.text : `${c.text}\n`)

  add('src/identity.ts', identityFile(m, header))
  add('src/settings.ts', settingsFile(m, header))
  add('src/ports.ts', portsFile(m, header))
  if (m.hasModel) add('src/model.ts', modelFile(m, header))
  if (m.hasFeatures) add('src/features.ts', featuresFile(m, header))
  if (mailboxPorts(d).length) add('src/mailboxes.ts', mailboxesFile(d, header))
  if (Object.keys(d.tools ?? {}).length) add('src/tools.ts', toolsFile(d, header))
  for (const f of loopFiles(d, header)) add(f.path, f.content)
  for (const f of chatApprovalFiles(d, header)) add(f.path, f.content)
  for (const f of harnessFiles(d, header)) add(f.path, f.content)
  for (const f of memoryFiles(d, header)) add(f.path, f.content)
  for (const f of planFiles(d, header)) add(f.path, f.content)
  for (const f of goalFiles(d, header)) add(f.path, f.content)
  for (const f of textsFiles(d, header)) add(f.path, f.content)
  for (const f of turnFiles(d, header)) add(f.path, f.content)
  for (const f of commandFiles(d, header)) add(f.path, f.content)
  for (const j of m.judgements.values()) add(`src/judgements/${j.file}.ts`, judgementFile(j, header))
  for (const mv of m.moves.values()) add(`src/decisions/${mv.file}.ts`, moveFile(mv, header))
  if (m.mails.size) add('src/decisions/mail.ts', mailDecisionsFile(m, header))
  if (m.hasDecisions) add('src/decisions/approvals.ts', approvalsFile(m, header))
  for (const a of actions) {
    add(`src/${a.file}`, a.text)
    if (a.custom) files[files.length - 1]!.yours = true
  }
  add('src/app.ts', appFile(m, actions, header))
  add('src/render.ts', renderFile(m, actions, header))
  add('src/cli.ts', cliFile(m, actions, header))
  add('src/main.ts', mainFile(header))
  add('src/index.ts', indexFile(m, header))

  add('test/app.test.ts', appTestFile(m, actions, header))
  add('test/cli.test.ts', cliTestFile(m, actions, header))
  if (cases.length) add('test/cases.test.ts', casesTestFile(m, actions, header))

  // a last guard: nothing that looks like a secret is ever written, wherever it came from
  const leaks: Issue[] = []
  for (const f of files) if (SECRET_PATTERNS.some((p) => p.test(f.content))) leaks.push({ path: f.path, message: 'looks like it holds a secret value. A secret is never written to a project: keep it in a setting.' })
  if (leaks.length) throw new GeneratorError('Nothing was written:', leaks)

  const seen = new Set<string>()
  for (const f of files) {
    if (seen.has(f.path)) throw new GeneratorError('Two files would be written to the same place:', [{ path: f.path, message: `"${kebab(f.path)}" is made twice. Rename an action, judgement or decision.` }])
    seen.add(f.path)
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
