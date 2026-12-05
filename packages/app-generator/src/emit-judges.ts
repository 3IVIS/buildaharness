// What a design's `judges` become: src/judges.ts (each fixed question to a model as a `defineJudge` definition over the shared `parts.judge`:
// the prompt, the JSON shape of the answer, how the answer is read, the verdict when there is no usable answer, and where a turn calls it) and
// test/judges.test.ts (a usable answer is read; an answer that is not JSON, has the wrong shape or fails to arrive gives the stated fail-safe;
// a blank text with `skip` costs no call). The model is a port. Nothing is written for a design without `judges`.
import type { AppDesign, DesignJudge, DesignJudgeAnswerField } from '@buildaharness/flow-spec/design'
import { KIT, RT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, camel, longString, oneLine, pascal, prop, str, upperSnake } from './text.js'

const tsOf = (f: DesignJudgeAnswerField): string => {
  if (f.type === 'strings') return 'string[]'
  if (f.type === 'integer') return 'number'
  if (f.type === 'string' && f.choices) return f.choices.map(str).join(' | ')
  return f.type
}

/** The JSON schema of the answer, as the model is asked for it. */
function schemaOf(j: DesignJudge): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const [k, f] of Object.entries(j.answer)) {
    properties[k] = {
      ...(f.type === 'strings' ? { type: 'array', items: { type: 'string' } } : { type: f.type }),
      ...(f.choices ? { enum: f.choices } : {}),
      ...(f.help ? { description: f.help } : {}),
    }
  }
  return { type: 'object', properties, required: Object.entries(j.answer).filter(([, f]) => !f.optional).map(([k]) => k), additionalProperties: false }
}

/** A usable answer for a test: the first choice, or a value of the field's kind. */
const sampleOf = (f: DesignJudgeAnswerField): unknown => (f.type === 'boolean' ? true : f.type === 'number' ? 1.5 : f.type === 'integer' ? 3 : f.type === 'strings' ? ['one'] : (f.choices?.[0] ?? 'text'))

/** The answer a test gives: every field, so an optional one is read as well. */
const sampleAnswer = (j: DesignJudge): Record<string, unknown> => Object.fromEntries(Object.entries(j.answer).map(([k, f]) => [k, sampleOf(f)]))

const verdictType = (j: DesignJudge): string => {
  if (j.verdict.field !== undefined) return tsOf(j.answer[j.verdict.field]!)
  return `{ ${Object.entries(j.answer).map(([k, f]) => `${prop(k)}${f.optional ? '?' : ''}: ${tsOf(f)}`).join('; ')} }`
}

export function judgesFile(d: Pick<AppDesign, 'judges'>, header: string): string {
  const code = new Lines()
  code.push(
    '/** What a field of an answer holds. */',
    "interface AnswerField { type: 'boolean' | 'string' | 'number' | 'integer' | 'strings'; choices?: readonly string[]; optional?: boolean }",
    '',
    '/** The fields of a parsed answer, each checked for its kind; undefined (not usable) when one that is needed is absent or of another kind. Fields the design does not name are dropped. */',
  )
  code.block('function readFields(parsed: unknown, fields: Readonly<Record<string, AnswerField>>): Record<string, unknown> | undefined {', () => {
    code.push("if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined", 'const given = parsed as Record<string, unknown>', 'const out: Record<string, unknown> = {}')
    code.block('for (const [key, field] of Object.entries(fields)) {', () => {
      code.push('const v = given[key]')
      code.push('if (v === undefined) {', '  if (field.optional) continue', '  return undefined', '}')
      code.push(
        "if (field.type === 'boolean' && typeof v !== 'boolean') return undefined",
        "if (field.type === 'number' && typeof v !== 'number') return undefined",
        "if (field.type === 'integer' && !(typeof v === 'number' && Number.isInteger(v))) return undefined",
        "if (field.type === 'strings' && !(Array.isArray(v) && v.every((x) => typeof x === 'string'))) return undefined",
        "if (field.type === 'string' && (typeof v !== 'string' || (field.choices !== undefined && !field.choices.includes(v)))) return undefined",
        'out[key] = v',
      )
    })
    code.push('return out')
  })
  code.blank()
  code.push(
    '/** What the app gives the judges: the model they ask, and what they report. */',
    'export interface JudgePorts {',
    '  /** The model client (the generated one is capped). */',
    '  llm: ILLMClient',
    '  model?: string',
    '  /** Told the usage of each call. */',
    '  onUsage?: JudgeCall[\'onUsage\']',
    '}',
    '',
  )
  const uses: string[] = []
  for (const [name, j] of Object.entries(d.judges!)) {
    const N = pascal(name)
    const c = camel(name)
    const field = j.verdict.field
    const U = upperSnake(name)
    const fieldsConst = `${U}_FIELDS`
    const VT = `${N}Verdict`
    const IT = j.input === 'text' ? 'string' : 'object'
    code.push(`/** The instructions of the judge \`${name}\`, as in the design (judges.${name}.system). */`)
    code.push(`export const ${U}_PROMPT =\n  ${longString(j.system, '  ')}`)
    code.blank()
    code.push(`/** The kind of each field of the answer of \`${name}\`. */`)
    code.push(`const ${fieldsConst}: Readonly<Record<string, AnswerField>> = ${lit(Object.fromEntries(Object.entries(j.answer).map(([k, f]) => [k, { type: f.type, ...(f.choices ? { choices: f.choices } : {}), ...(f.optional ? { optional: true } : {}) }])))}`)
    code.blank()
    code.push(`/** What \`${name}\` gives back${field !== undefined ? ` (the answer's \`${field}\`)` : ' (the whole answer)'}. */`)
    code.push(`export type ${VT} = ${verdictType(j)}`)
    code.blank()
    code.push(`/** The verdict of \`${name}\` when the model gives no usable answer (${j.fail_safe.mode === 'open' ? 'fail open: work goes on' : 'fail closed: it blocks or asks'}). */`)
    code.push(`export const ${U}_FAIL_SAFE: ${VT} = ${lit(j.fail_safe.verdict)}`)
    code.blank()
    code.push(`/** The questions of \`${name}\`: the prompt, the shape of the answer, how it is read, and the verdict when there is none. */`)
    code.block(`export const ${c}Judge = defineJudge<${IT}, ${VT}>({`, () => {
      code.push(`marker: ${str(j.marker)},`)
      code.push(j.untrusted_input ? `system: \`\${${U}_PROMPT}\\n\\n\${UNTRUSTED_CONTENT_PROMPT}\`,` : `system: ${U}_PROMPT,`)
      code.push(`schema: ${lit(schemaOf(j))},`)
      code.push(`input: (input) => ${j.untrusted_input ? 'wrapUntrusted(input)' : 'input'},`)
      code.push(field !== undefined ? `read: (parsed) => readFields(parsed, ${fieldsConst})?.[${str(field)}] as ${VT} | undefined,` : `read: (parsed) => readFields(parsed, ${fieldsConst}) as ${VT} | undefined,`)
      code.push(`unusable: { ${j.fail_safe.mode === 'open' ? 'failOpen' : 'failClosed'}: () => ${U}_FAIL_SAFE },`)
      if (j.skip) code.push(`skip: (input) => (input.trim() === '' ? ${lit(j.skip.verdict)} : undefined),`)
    }, '})')
    code.blank()
    uses.push(`${prop(name)}: ${lit(j.used_by)},`)
  }
  code.push('/** Where a turn calls each judge: the `app:<name>` stage of the turn, whose function you write. */')
  code.block('export const JUDGE_USES = {', () => code.push(...uses), '} as const')
  code.blank()
  code.push('/** The judges, over the model the app gives. A judge asks once; an answer that is not usable gives its stated fail-safe. */')
  code.block('export function createJudges(ports: JudgePorts) {', () => {
    code.push(`const call = (): JudgeCall => ({ client: ports.llm, ...(ports.model !== undefined ? { model: ports.model } : {}), ...(ports.onUsage ? { onUsage: ports.onUsage } : {}) })`)
    code.block('return {', () => {
      for (const [name, j] of Object.entries(d.judges!)) {
        code.push(`/** ${oneLine(`The judge ${name}.`)} \`signal\` ends the wait at once. */`)
        code.push(`${prop(name)}: (input: ${j.input === 'text' ? 'string' : 'object'}, signal?: AbortSignal): Promise<${pascal(name)}Verdict> => ${camel(name)}Judge(input, { ...call(), ...(signal ? { signal } : {}) }),`)
      }
    }, '}')
  })
  code.blank()
  code.push('export type Judges = ReturnType<typeof createJudges>')
  return assemble(header, code.toString(), [
    value(RT, 'defineJudge'), value(RT, 'UNTRUSTED_CONTENT_PROMPT'), value(RT, 'wrapUntrusted'), type(RT, 'ILLMClient'), type(RT, 'JudgeCall'),
  ])
}

export function judgesTestFile(d: Pick<AppDesign, 'judges'>, header: string): string {
  const code = new Lines()
  code.block(`describe(${str('judges')}, () => {`, () => {
    for (const [name, j] of Object.entries(d.judges!)) {
      const answer = sampleAnswer(j)
      const expected = j.verdict.field !== undefined ? answer[j.verdict.field] : answer
      const input = j.input === 'text' ? "'something to judge'" : '{ item: 1 }'
      const model = (reply: string): string => `scriptedModel(() => ${reply.startsWith('{') ? `(${reply})` : reply})`
      code.block(`describe(${str(name)}, () => {`, () => {
        code.block("it('asks once with its own prompt and shape, and gives the verdict the answer holds', async () => {", () => {
          code.push(`const llm = ${model(`{ json: ${lit(answer)} }`)}`, `const verdict = await createJudges({ llm }).${name}(${input})`, `expect(verdict).toEqual(${lit(expected)})`, 'expect(llm.calls).toHaveLength(1)')
          code.push(`expect(llm.calls[0]!.system).toContain(${str(j.marker)})`, `expect(llm.calls[0]!.schema).toEqual(${lit(schemaOf(j))})`)
          if (j.untrusted_input) code.push("expect(llm.calls[0]!.system).toContain(UNTRUSTED_CONTENT_PROMPT)", "expect(llm.calls[0]!.user).toBe(wrapUntrusted('something to judge'))")
          else code.push(j.input === 'text' ? "expect(llm.calls[0]!.user).toBe('something to judge')" : "expect(JSON.parse(llm.calls[0]!.user)).toEqual({ item: 1 })")
          code.push('expect(llm.unmatched).toEqual([])')
        }, '})')
        code.block(`it('gives the stated fail-safe (${j.fail_safe.mode === 'open' ? 'open' : 'closed'}) when the answer is not JSON, has the wrong shape, or the call fails', async () => {`, () => {
          const wrong = Object.entries(j.answer).find(([, f]) => !f.optional)
          code.push(`const fail = ${lit(j.fail_safe.verdict)}`)
          code.push(`expect(await createJudges({ llm: ${model("'no json here'")} }).${name}(${input})).toEqual(fail)`)
          code.push(`expect(await createJudges({ llm: ${model(`{ json: ${wrong ? lit(Object.fromEntries(Object.entries(answer).filter(([k]) => k !== wrong[0]))) : '[]'} }`)} }).${name}(${input})).toEqual(fail)`)
          code.push(`expect(await createJudges({ llm: ${model("{ fail: 'down' }")} }).${name}(${input})).toEqual(fail)`)
        }, '})')
        if (j.skip) {
          code.block("it('a blank text needs no call', async () => {", () => {
            code.push(`const llm = ${model("'unused'")}`, `expect(await createJudges({ llm }).${name}('  ')).toEqual(${lit(j.skip!.verdict)})`, 'expect(llm.calls).toHaveLength(0)')
          }, '})')
        }
        code.block("it('is called from the stages the design names', () => {", () => {
          code.push(`expect(JUDGE_USES.${name}).toEqual(${lit(j.used_by)})`)
        }, '})')
      }, '})')
    }
  }, '})')
  const needsUntrusted = Object.values(d.judges!).some((j) => j.untrusted_input)
  return assemble(header, code.toString(), [
    value('../src/judges.js', 'createJudges'), value('../src/judges.js', 'JUDGE_USES'), value(KIT, 'scriptedModel'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
    ...(needsUntrusted ? [value(RT, 'UNTRUSTED_CONTENT_PROMPT'), value(RT, 'wrapUntrusted')] : []),
  ])
}

/** The files of a design's judges; none for a design without. */
export function judgeFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.judges || Object.keys(d.judges).length === 0) return []
  return [
    { path: 'src/judges.ts', content: judgesFile(d, header) },
    { path: 'test/judges.test.ts', content: judgesTestFile(d, header) },
  ]
}
