// What a design's `claims` and `ask_and_apply` become, over the generated texts (src/texts.ts):
//   src/claims.ts             the claims of a text (add one, check each against its passage with a judge; a judge that cannot answer
//                             leaves the claim `unchecked`), and test/claims.test.ts;
//   src/ask-and-apply.ts      the held call of the proposing tool (a suggestion held for a yes; a yes accepts it, a no rejects it, an
//                             answer to one that is no longer pending is `gone`), optionally `suggest` (the model is asked for an edit
//                             over `parts.ask_and_apply`), and test/ask-and-apply.test.ts.
// Nothing is written for a design without these sections.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { CLAIM_LINE, CLAIM_REASON } from './outcome-strings.js'
import { KIT, RT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, longString, prop, str, upperSnake } from './text.js'

export function claimsFile(d: AppDesign, header: string): string {
  const c = d.claims!
  const j = d.judges![c.judge]!
  const U = upperSnake(c.judge)
  const code = new Lines()
  code.push(
    `/** What the design says about claims (\`claims\`). */`,
    `const CLAIMS = ${lit({ list: c.list, textField: c.text_field, passageField: c.passage_field, idPrefix: c.id_prefix, verdictField: c.verdict_field, supported: c.supported, ...(c.reason_field ? { reasonField: c.reason_field } : {}), marker: c.unchecked.marker, failOpen: c.unchecked.fail_open === true })} as const`,
    '',
    '/** What the check of one claim found. */',
    'export interface ClaimCheck {',
    '  id: string',
    '  /** The judge\'s answer (its fail-safe when it could not answer: then `unchecked` is true). */',
    `  verdict: Awaited<ReturnType<Judges[${str(c.judge)}]>>`,
    '  /** The judge could not answer. */',
    '  unchecked: boolean',
    `  /** The passage backs the claim${c.unchecked.fail_open ? ', or the judge could not answer (fail open)' : ''}. */`,
    '  ok: boolean',
    '  /** One line: the id, the marker or the verdict, and the reason. */',
    '  line: string',
    '}',
    '',
    '/** What the claims need: the texts, the store the claims are saved in and the judges (made on first use, so a model is asked for only when a claim is checked). */',
    'export interface ClaimsPorts {',
    '  texts: Texts',
    '  memory: MemoryAdapter',
    '  judges: () => Promise<Judges>',
    '}',
    '',
    'type ClaimRecord = Record<string, unknown>',
    '',
    '/** The claims of the texts: add one with the passage it cites, check them one by one. */',
  )
  code.block('export function createClaims(ports: ClaimsPorts) {', () => {
    code.push('const store = createTextStore(ports.memory)')
    code.push('const claimsOf = (meta: Record<string, unknown>): ClaimRecord[] => (Array.isArray(meta[CLAIMS.list]) ? (meta[CLAIMS.list] as ClaimRecord[]) : [])')
    code.block('return {', () => {
      code.push('/** Adds a claim and the passage it cites; gives its id. */')
      code.block('async add(article: string, text: string, passage: string): Promise<string> {', () => {
        code.push('const bundle = await ports.texts.get(article)', 'const claims = claimsOf(bundle.meta as unknown as Record<string, unknown>)', 'const id = `${CLAIMS.idPrefix}${claims.length + 1}`')
        code.push('await store.save(article, { ...bundle, meta: { ...bundle.meta, [CLAIMS.list]: [...claims, { id, [CLAIMS.textField]: text, [CLAIMS.passageField]: passage }] } })', 'return id')
      }, '},')
      code.push('/** Asks the judge about each claim, in order. A judge that could not answer leaves the claim unchecked, never supported or refuted. */')
      code.block('async check(article: string): Promise<ClaimCheck[]> {', () => {
        code.push('const claims = claimsOf((await ports.texts.get(article)).meta as unknown as Record<string, unknown>)', 'const judges = await ports.judges()', 'const out: ClaimCheck[] = []')
        code.block('for (const claim of claims) {', () => {
          code.push(`const verdict = await judges.${prop(c.judge)}(\`Claim: \${String(claim[CLAIMS.textField])}\\nPassage: \${String(claim[CLAIMS.passageField])}\`)`)
          code.push(`const answer = verdict as Record<string, unknown>`)
          code.push(`const fallback = ${U}_FAIL_SAFE as Record<string, unknown>`)
          code.push('const unchecked = Object.keys(fallback).every((k) => answer[k] === fallback[k])')
          code.push('const supported = !unchecked && answer[CLAIMS.verdictField] === CLAIMS.supported')
          if (c.reason_field) code.push(`const reason = typeof answer[CLAIMS.reasonField] === 'string' && answer[CLAIMS.reasonField] !== '' && !unchecked ? ${CLAIM_REASON} : ''`)
          else code.push("const reason = ''")
          code.push(`out.push({ id: String(claim.id), verdict, unchecked, ok: supported || (unchecked && CLAIMS.failOpen), line: ${CLAIM_LINE} })`)
        }, '}')
        code.push('return out')
      }, '},')
    }, '}')
  })
  code.blank()
  code.push('export type Claims = ReturnType<typeof createClaims>')
  void j
  return assemble(header, code.toString(), [
    type(RT, 'MemoryAdapter'),
    value('./texts.js', 'createTextStore'),
    type('./texts.js', 'Texts'),
    type('./judges.js', 'Judges'),
    value('./judges.js', `${U}_FAIL_SAFE`),
  ])
}

export function claimsTestFile(d: AppDesign, header: string): string {
  const c = d.claims!
  const j = d.judges![c.judge]!
  const answer = (verdict: string): Record<string, unknown> => Object.fromEntries(Object.entries(j.answer).map(([k, f]) => [k, k === c.verdict_field ? verdict : f.type === 'boolean' ? true : f.type === 'number' ? 1.5 : f.type === 'integer' ? 3 : f.type === 'strings' ? ['one'] : (f.choices?.[0] ?? 'a reason')]))
  const field = j.answer[c.verdict_field]!
  const other = field.choices?.find((x) => x !== c.supported) ?? 'refuted'
  const code = new Lines()
  code.push(
    `const TEXT = { title: 'T', markdown: 'The cat sat on the mat.' }`,
    '',
    'async function setup(model: ReturnType<typeof scriptedModel>) {',
    '  const memory = new InMemoryAdapter()',
    '  const texts = createTexts({ memory })',
    '  const id = await texts.create(TEXT.title, TEXT.markdown)',
    '  const claims = createClaims({ texts, memory, judges: async () => createJudges({ llm: model }) })',
    '  return { id, claims }',
    '}',
    '',
  )
  code.block(`describe('claims', () => {`, () => {
    code.block("it('adds claims with their passages, numbered, and keeps them with the text', async () => {", () => {
      code.push('const { id, claims } = await setup(scriptedModel(() => ({ fail: \'unused\' })))')
      code.push(`expect(await claims.add(id, 'Cats sit.', 'A cat sat.')).toBe(${str(`${c.id_prefix}1`)})`, `expect(await claims.add(id, 'Cats nap.', 'A cat napped.')).toBe(${str(`${c.id_prefix}2`)})`)
    }, '})')
    code.block("it('reports each claim as the judge answers, and one the judge cannot answer as unchecked', async () => {", () => {
      code.push(`const answers = [${lit(answer(c.supported))}, ${lit(answer(other))}]`)
      code.push('let n = 0')
      code.push("const model = scriptedModel(() => (n < answers.length ? { json: answers[n++] } : { fail: 'down' }))")
      code.push('const { id, claims } = await setup(model)')
      code.push("await claims.add(id, 'One.', 'p1')", "await claims.add(id, 'Two.', 'p2')", "await claims.add(id, 'Three.', 'p3')")
      code.push('const checks = await claims.check(id)')
      code.push(`expect(checks.map((x) => x.ok)).toEqual([true, false, ${c.unchecked.fail_open === true}])`)
      code.push('expect(checks.map((x) => x.unchecked)).toEqual([false, false, true])')
      code.push(`expect(checks[2]!.line).toBe(${str(`${c.id_prefix}3 ${c.unchecked.marker}`)})`)
      code.push('expect(model.calls[0]!.user).toContain(\'Claim: One.\')', "expect(model.calls[0]!.user).toContain('p1')")
    }, '})')
  }, '})')
  return assemble(header, code.toString(), [
    value('../src/claims.js', 'createClaims'), value('../src/judges.js', 'createJudges'), value('../src/texts.js', 'createTexts'), value(RT, 'InMemoryAdapter'),
    value(KIT, 'scriptedModel'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
  ])
}

export function askAndApplyFile(d: AppDesign, header: string): string {
  const a = d.ask_and_apply!
  const n = d.texts?.name ?? 'article'
  const code = new Lines()
  code.push(
    `/** What the design says about the proposing tool (\`ask_and_apply\`). */`,
    `const EDIT = ${lit({ tool: a.tool, by: a.by, waits: a.waits, applied: a.applied })} as const`,
    '',
    '/** The held call of the proposing tool: the proposal waits as a suggestion; a yes accepts it, a no rejects it. */',
  )
  code.block("export function createEditHeld(ports: { texts: Texts }): ChatHooks['held'] {", () => {
    code.push("const fill = (template: string, values: Record<string, string>): string => template.replace(/\\{(\\w+)\\}/g, (_, k: string) => values[k] ?? '')")
    code.block('return {', () => {
      code.block('stage: async (call) => {', () => {
        code.push('const input = call.input as Record<string, string>')
        code.push(`const made = await ports.texts.propose(input.${n} ?? '', { quote: input.quote ?? '', replacement: input.replacement ?? '', reason: input.reason ?? '', by: EDIT.by })`)
        code.push('if (!made.ok) throw new AppActionError(made.reason)')
        code.push(`return { pendingActionId: \`\${input.${n}}/\${made.suggestion.id}\`, reason: fill(EDIT.waits, { id: made.suggestion.id }) }`)
      }, '},')
      code.push('/** A suggestion that is no longer pending (its passage changed, or it was answered) is `gone`: nothing is applied. */')
      code.block('answer: async (id, approved) => {', () => {
        code.push("const at = id.lastIndexOf('/')", 'const article = id.slice(0, at)', 'const suggestion = id.slice(at + 1)')
        code.push('const found = (await ports.texts.get(article).catch(() => undefined))?.meta.suggestions.find((s) => s.id === suggestion)')
        code.push("if (!found || found.state !== 'pending') return { status: 'gone' }")
        code.block('if (!approved) {', () => code.push('await ports.texts.reject(article, suggestion)', "return { status: 'declined' }"), '}')
        code.push('const accepted = await ports.texts.accept(article, suggestion)')
        code.push(`return accepted.ok ? { status: 'applied', text: fill(EDIT.applied, { id: suggestion, ${n === 'article' ? 'article' : `${n}: article`} }) } : { status: 'failed', error: accepted.reason }`)
      }, '},')
    }, '}')
  })
  const candidates = [value(RT, 'AppActionError'), type('./chat.js', 'ChatHooks'), type('./texts.js', 'Texts')]
  if (a.system !== undefined) {
    code.blank()
    code.push(
      '/** What the model is asked for: where to change the text, what to put there and why. */',
      `const SYSTEM =\n  ${longString(a.system, '  ')}`,
      '',
      'const SCHEMA = { type: \'object\', properties: { quote: { type: \'string\' }, replacement: { type: \'string\' }, reason: { type: \'string\' } }, required: [\'quote\', \'replacement\', \'reason\'], additionalProperties: false }',
      '',
      '/** The model proposes an edit for an instruction (over `parts.ask_and_apply`): the answer is held as a suggestion, and nothing changes until a yes. */',
    )
    code.block('export function createEditSuggester(ports: { texts: Texts; model: () => Promise<Model> }) {', () => {
      code.block('return {', () => {
        code.block("async suggest(article: string, instruction: string): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {", () => {
          code.push('const bundle = await ports.texts.get(article)')
          code.push('const model = await ports.model()')
          code.block('return askAndApply<{ quote: string; replacement: string; reason: string }, { ok: true; id: string } | { ok: false; reason: string }>({', () => {
            code.push('client: model.llm,', "callType: 'edit_suggestion',", 'system: SYSTEM,', 'input: `Instruction: ${instruction}\\n\\n${wrapUntrusted(bundle.markdown)}`,', 'schema: SCHEMA,')
            code.push("read: (parsed) => (typeof parsed === 'object' && parsed !== null && ['quote', 'replacement', 'reason'].every((k) => typeof (parsed as Record<string, unknown>)[k] === 'string') ? (parsed as { quote: string; replacement: string; reason: string }) : undefined),")
            code.block('apply: async (answer) => {', () => {
              code.push('const made = await ports.texts.propose(article, { ...answer, by: EDIT.by })', 'return made.ok ? { ok: true, id: made.suggestion.id } : { ok: false, reason: made.reason }')
            }, '},')
            code.push('failed: (reason) => ({ ok: false, reason }),')
          }, '})')
        }, '},')
      }, '}')
    })
    candidates.push(value(RT, 'askAndApply'), value(RT, 'wrapUntrusted'), type('./model.js', 'Model'))
  }
  return assemble(header, code.toString(), candidates)
}

export function askAndApplyTestFile(d: AppDesign, header: string): string {
  const a = d.ask_and_apply!
  const code = new Lines()
  code.push(
    "const BODY = 'The cat sat on the mat. The dog ran home.'",
    '',
    'async function setup() {',
    '  const texts = createTexts({ memory: new InMemoryAdapter() })',
    '  const id = await texts.create(\'T\', BODY)',
    '  return { texts, id, held: createEditHeld({ texts }) }',
    '}',
    '',
    `const call = (article: string, quote: string) => ({ id: 'c1', name: ${str(a.tool)}, input: { ${d.texts?.name && d.texts.name !== 'article' ? `${d.texts.name}: article` : 'article'}, quote, replacement: 'The cat slept.', reason: 'shorter' } }) as never`,
    '',
  )
  code.block(`describe('the held call of ${a.tool}', () => {`, () => {
    code.block('it(\'holds a proposal and applies it on a yes\', async () => {', () => {
      code.push("const { texts, id, held } = await setup()", "const staged = await held.stage(call(id, 'The cat sat on the mat.'), 'ask' as never)", "expect((await texts.get(id)).markdown).toBe(BODY)")
      code.push("expect(await held.answer(staged.pendingActionId, true)).toMatchObject({ status: 'applied' })", "expect((await texts.get(id)).markdown).toBe('The cat slept. The dog ran home.')")
    }, '})')
    code.block("it('changes nothing on a no, and answers gone a second time', async () => {", () => {
      code.push("const { texts, id, held } = await setup()", "const staged = await held.stage(call(id, 'The dog ran home.'), 'ask' as never)")
      code.push("expect(await held.answer(staged.pendingActionId, false)).toEqual({ status: 'declined' })", "expect((await texts.get(id)).markdown).toBe(BODY)", "expect(await held.answer(staged.pendingActionId, true)).toEqual({ status: 'gone' })")
    }, '})')
    code.block("it('answers gone when the passage changed before the yes', async () => {", () => {
      code.push("const { texts, id, held } = await setup()", "const staged = await held.stage(call(id, 'The cat sat on the mat.'), 'ask' as never)", "await texts.updateText(id, 'Nothing is left of it.')")
      code.push("expect(await held.answer(staged.pendingActionId, true)).toEqual({ status: 'gone' })")
    }, '})')
    code.block("it('refuses a quote that is not in the text', async () => {", () => {
      code.push("const { id, held } = await setup()", "await expect(held.stage(call(id, 'not there at all'), 'ask' as never)).rejects.toThrow()")
    }, '})')
  }, '})')
  return assemble(header, code.toString(), [
    value('../src/ask-and-apply.js', 'createEditHeld'), value('../src/texts.js', 'createTexts'), value(RT, 'InMemoryAdapter'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
  ])
}

/** The files of a design's claims and proposing tool; none for a design without. */
export function writePartFiles(d: AppDesign, header: string): SectionFile[] {
  const out: SectionFile[] = []
  if (d.claims) out.push({ path: 'src/claims.ts', content: claimsFile(d, header) }, { path: 'test/claims.test.ts', content: claimsTestFile(d, header) })
  if (d.ask_and_apply) out.push({ path: 'src/ask-and-apply.ts', content: askAndApplyFile(d, header) }, { path: 'test/ask-and-apply.test.ts', content: askAndApplyTestFile(d, header) })
  return out
}

/**
 * A design that asks for generated bodies over its texts (a `body` of a custom action, `claims`, `ask_and_apply` or `texts.read_tools`) gets
 * the texts wired into the app: the service is made in `createApp`, given to the actions and the chat hooks, and exposed. A design with
 * `texts` alone keeps the store and nothing else, as before.
 */
export function wiresTexts(d: AppDesign): boolean {
  return d.texts !== undefined && (d.claims !== undefined || d.ask_and_apply !== undefined || d.texts.read_tools !== undefined || Object.values(d.custom_actions ?? {}).some((a) => a.body !== undefined))
}
