// What a FlowSpec must look like before a compiler writes code from it. The generated code is executed, so every string
// from a flow is untrusted. The same rules as adapter/codegen_guard.py (codegen-guard.test.ts and the differential
// cases there keep them in step); every compiler calls prepareForCodegen() first.
//
// * identifiers, references and enumerated settings: a restricted character set;
// * numeric and boolean settings: must be numbers and booleans, they are written into code as they are;
// * condition expressions: a small grammar of values and comparisons, with no calls, subscripts or attributes of values;
// * single-line text (names, labels, descriptions, roles): kept to one line and unable to close a comment or docstring.
//
// Free text (prompts, goals) may hold anything; the compilers escape it where they write it.
import { repr } from './python.js'
import type { RawSpec } from './types.js'

export class UnsafeSpecError extends Error {
  override name = 'UnsafeSpecError'
}

const KEY = /^[A-Za-z0-9_$.\-@/[\]]*$/
const NAME = /^[A-Za-z0-9_$.\-[\]]*$/
const REF = /^[A-Za-z0-9_\-./:@~+]*$/
// a URL may name environment variables: ${TAVILY_MCP_URL}
const URL_PATTERN = /^(?:[A-Za-z0-9_\-./:@~+?&=%#]|\$\{[A-Za-z_]\w*\})*$/
// Agent ids may be written like names ("Senior Writer"). No quotes: some compilers quote them by hand.
const AGENT = /^[A-Za-z0-9_\-. ]*$/
const PROJECT = /^[A-Za-z0-9_\-./: ]*$/

const words = (text: string) => new Set(text.split(' '))
const NAME_FIELDS = words(
  'id type from to target default_target store_id tool_id output_key output_field flow_ref mode backend tier scope write_mode retrieval_mode memory_access tool_approval source process_type speaker_selection join_reducer wait_for provider on_timeout on_fail backoff memory_store_id reducer input_key result_key concept_id process_concept_id spec_version targets context_from tools compatible preferred_adapter',
)
const REF_FIELDS = words('tool_ref fn_ref join_fn_ref speaker_selection_fn_ref reducer_fn_ref connection_env model embedding_model namespace')
const AGENT_FIELDS = words('agent_ref manager_agent_ref agents')
// maps from a name to a path (parallel_fork nests one level deeper)
const PATH_MAPS = words('input_map output_map')
const NUMBER_FIELDS = words('max_rounds max_iter max_tokens temperature top_p top_k min_score timeout_seconds max_attempts max_retries delay_ms dimensions frequency_penalty presence_penalty')
const BOOLEAN_FIELDS = words('async_execution allow_delegation allow_repeat_speaker enabled')
const LINE_FIELDS = words('name label description role')
// JSON Schemas written by the flow's author: their keys are property names, their values are not settings of ours
const SCHEMA_FIELDS = words('output_schema input_schema resume_schema schema state_schema')

// ASCII spaces only, as Python's re.ASCII
const TOKEN = /[ \t\n\r\f\v]*(?:(?<path>\$(?:\.[A-Za-z_]\w*|\[\d+\])+)|(?<number>-?\d+(?:\.\d+)?)|(?<string>'[^'"\\\n\r{}`$]*'|"[^'"\\\n\r{}`$]*")|(?<word>[A-Za-z_]\w*)|(?<op>==|!=|>=|<=|&&|\|\||>|<|!|\(|\)))/y
const COMPARISONS = new Set(['==', '!=', '>', '>=', '<', '<=', 'contains', 'in'])
const LITERALS = new Set(['true', 'false', 'null', 'True', 'False', 'None'])

/**
 * or := and (('||'|'or') and)*; and := unary (('&&'|'and') unary)*; unary := ('!'|'not') unary | comparison;
 * comparison := operand (operator operand)?; operand := $.path | number | string | true/false/null | '(' or ')'.
 */
export function checkExpression(expression: string): void {
  const fail = () =>
    new UnsafeSpecError(
      `unsupported condition expression: ${repr(expression)}. Use $.state paths, numbers, quoted text, true/false/null, ==, !=, <, <=, >, >=, contains, in, &&, ||, !, and parentheses.`,
    )
  const tokens: { kind: string; text: string }[] = []
  let position = 0
  while (/[^ \t\n\r\f\v]/.test(expression.slice(position))) {
    TOKEN.lastIndex = position
    const match = TOKEN.exec(expression)
    if (!match?.groups) throw new UnsafeSpecError(`unsupported condition expression: ${repr(expression)}`)
    const [kind, text] = Object.entries(match.groups).find(([, v]) => v !== undefined) as [string, string]
    tokens.push({ kind, text })
    position = TOKEN.lastIndex
  }
  let index = 0
  const peek = () => tokens[index]?.text ?? ''
  const take = () => {
    const token = tokens[index]
    if (!token) throw fail()
    index += 1
    return token
  }
  const operand = (depth: number): void => {
    const { kind, text } = take()
    if (text === '(') {
      disjunction(depth + 1)
      if (take().text !== ')') throw fail()
    } else if (!(kind === 'path' || kind === 'number' || kind === 'string' || LITERALS.has(text))) throw fail()
  }
  const unary = (depth: number): void => {
    if (depth > 20) throw fail()
    if (peek() === '!' || peek() === 'not') {
      take()
      unary(depth + 1)
      return
    }
    operand(depth)
    if (COMPARISONS.has(peek())) {
      take()
      operand(depth)
    }
  }
  const conjunction = (depth: number): void => {
    unary(depth)
    while (peek() === '&&' || peek() === 'and') {
      take()
      unary(depth)
    }
  }
  const disjunction = (depth: number): void => {
    conjunction(depth)
    while (peek() === '||' || peek() === 'or') {
      take()
      conjunction(depth)
    }
  }
  if (!tokens.length) return
  disjunction(0)
  if (index !== tokens.length) throw fail()
}

function singleLine(text: string): string {
  let out = text.replace(/[\r\n\u2028\u2029\x00]+/g, ' ').split('"""').join("'''").split('*/').join('* /')
  out = out.replace(/\\+$/, '')
  // a trailing quote would merge with the quotes that close a docstring
  return out.endsWith('"') ? `${out} ` : out
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function match(value: unknown, pattern: RegExp, where: string): void {
  const check = (text: string) => {
    if (!pattern.test(text)) throw new UnsafeSpecError(`${where} has characters that are not allowed: ${repr([...text].slice(0, 80).join(''))}`)
  }
  if (typeof value === 'string') check(value)
  else if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') check(item)
}

function paths(value: unknown, where: string): void {
  if (isObject(value)) for (const item of Object.values(value)) paths(item, where)
  else match(value, NAME, where)
}

const isEmpty = (v: unknown) => v === null || v === undefined

function walk(value: unknown, where: string, inSchema: boolean, depth: number): unknown {
  if (depth > 40) throw new UnsafeSpecError('spec is nested too deeply')
  if (Array.isArray(value)) return value.map((item) => walk(item, where, inSchema, depth + 1))
  if (!isObject(value)) return value
  const result: [string, unknown][] = []
  for (const [key, item] of Object.entries(value)) {
    if (!KEY.test(key)) throw new UnsafeSpecError(`key has characters that are not allowed in ${where || 'spec'}: ${repr([...key].slice(0, 80).join(''))}`)
    const here = where ? `${where}.${key}` : key
    const schemaHere = inSchema || SCHEMA_FIELDS.has(key)
    if (key === 'expr' && typeof item === 'string') checkExpression(item)
    else if (AGENT_FIELDS.has(key)) match(item, AGENT, here)
    else if (key === 'type' && schemaHere) match(item, NAME, here)
    else if (key === 'id' && where === 'agents') match(item, AGENT, here)
    else if (NAME_FIELDS.has(key)) match(item, NAME, here)
    else if (REF_FIELDS.has(key)) match(item, REF, here)
    else if (key === 'mcp_server_url') match(item, URL_PATTERN, here)
    else if (key === 'project') match(item, PROJECT, here)
    else if (PATH_MAPS.has(key) && !schemaHere) paths(item, here)
    if (!schemaHere) {
      if ((NUMBER_FIELDS.has(key) || key.startsWith('max_')) && !(isEmpty(item) || typeof item === 'number' || typeof item === 'boolean')) {
        throw new UnsafeSpecError(`${here} must be a number`)
      }
      const boolean = BOOLEAN_FIELDS.has(key) || key.startsWith('show_') || key.startsWith('require_') || key === 'read_only'
      if (boolean && !(isEmpty(item) || typeof item === 'boolean')) throw new UnsafeSpecError(`${here} must be true or false`)
    }
    // harness settings are written into code as they are: only plain names are allowed as text
    if (key === 'harness_config' && isObject(item)) {
      for (const [setting, settingValue] of Object.entries(item)) {
        match(settingValue, NAME, `${here}.${setting}`)
        if (isObject(settingValue)) throw new UnsafeSpecError(`${here}.${setting} must not be an object`)
      }
    }
    // transform mappings name where to read from and write to
    if (key === 'mapping' && Array.isArray(item)) {
      for (const entry of item) if (isObject(entry)) paths(Object.fromEntries(['from', 'to'].filter((k) => k in entry).map((k) => [k, entry[k]])), here)
    }
    if (key === 'prompt_ref' && isObject(item) && 'version' in item && !(item['version'] === null || typeof item['version'] === 'boolean' || Number.isInteger(item['version']))) {
      throw new UnsafeSpecError(`${here}.version must be a number`)
    }
    result.push([key, LINE_FIELDS.has(key) && typeof item === 'string' ? singleLine(item) : walk(item, here, schemaHere, depth + 1)])
  }
  return Object.fromEntries(result)
}

/** A copy of the spec that is safe to write code from; throws UnsafeSpecError otherwise. */
export function prepareForCodegen(spec: RawSpec): RawSpec {
  if (!isObject(spec)) throw new UnsafeSpecError('spec must be a JSON object')
  return walk(spec, '', false, 0) as RawSpec
}
