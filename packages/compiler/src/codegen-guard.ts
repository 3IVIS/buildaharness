// What a FlowSpec must look like before a compiler writes code from it. The generated code is executed, so every string
// from a flow is untrusted. The same rules as adapter/codegen_guard.py (codegen-guard.test.ts and the differential
// cases there keep them in step); every compiler calls prepareForCodegen() first.
//
// * identifiers, references and enumerated settings: a restricted character set;
// * numeric and boolean settings: must be numbers and booleans, they are written into code as they are;
// * condition expressions: a small grammar of values and comparisons, with no calls, subscripts or attributes of values;
// * single-line text (names, labels, descriptions, roles): kept to one line and unable to close a comment or docstring.
//
// A setting these rules know must also have the right kind of JSON value: a list or object where text belongs is
// refused, never passed on unchecked. The exceptions are the author's own data (schema defaults and examples, initial
// inputs, a registered node's config), which the compilers only ever write as quoted literals.
//
// Free text (prompts, goals) may hold anything; the compilers escape it where they write it.
import { SpecError } from './check-shape.js'
import { ExpressionError, parseExpression } from './expression.js'
import { repr } from './python.js'
import type { RawSpec } from './types.js'

export class UnsafeSpecError extends SpecError {
  override name: string = 'UnsafeSpecError'
}

export const KEY = /^[A-Za-z0-9_$.\-@/[\]]*$/
export const NAME = /^[A-Za-z0-9_$.\-[\]]*$/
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
// settings that name one thing: a list or object here would be written into code with its contents unchecked
const SINGLE_FIELDS = words('expr output_key output_field store_id tool_id memory_store_id flow_ref default_target input_key result_key concept_id process_concept_id tool_ref fn_ref join_fn_ref speaker_selection_fn_ref reducer_fn_ref')
// maps from a name to a path (parallel_fork nests one level deeper)
const PATH_MAPS = words('input_map output_map')
const NUMBER_FIELDS = words('max_rounds max_iter max_tokens temperature top_p top_k min_score timeout_seconds max_attempts max_retries delay_ms dimensions frequency_penalty presence_penalty concurrency node_version')
const BOOLEAN_FIELDS = words('async_execution allow_delegation allow_repeat_speaker enabled')
const LINE_FIELDS = words('name label description role title')
// free text: any characters, but it must be text
const TEXT_FIELDS = words('goal backstory system_prompt prompt_template prompt task_description expected_output retry_prompt initial_message key_expr query_expr value_expr over')
// maps keyed by names the author chose: an entry called "name" or "model" is not a setting
const NAMED_MAPS = words('tools memory_stores properties $defs definitions patternProperties')
// the author's own data inside a schema
const SCHEMA_DATA = words('default enum const example examples')
// JSON Schemas written by the flow's author: their keys are property names, their values are not settings of ours
const SCHEMA_FIELDS = words('output_schema input_schema resume_schema schema state_schema')

/** Refuses a condition expression outside the grammar of expression.ts. */
export function checkExpression(expression: string): void {
  try {
    parseExpression(expression)
  } catch (error) {
    if (!(error instanceof ExpressionError)) throw error
    const refused = `unsupported condition expression: ${repr(expression)}`
    if (error.at === 'token') throw new UnsafeSpecError(refused)
    throw new UnsafeSpecError(`${refused}. Use $.state paths, numbers, quoted text, true/false/null, ==, !=, <, <=, >, >=, contains, in, &&, ||, !, and parentheses.`)
  }
}

function singleLine(text: string): string {
  // every character str.splitlines() (which the compilers indent by) or JavaScript may end a line at
  let out = text.replace(/[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029\x00]+/g, ' ').split('\"\"\"').join("'''").split('*/').join('* /')
  out = out.replace(/\\+$/, '')
  // a trailing quote would merge with the quotes that close a docstring
  return out.endsWith('"') ? `${out} ` : out
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isEmpty = (v: unknown) => v === null || v === undefined
const isScalar = (v: unknown) => typeof v === 'number' || typeof v === 'boolean'

/** Text of the allowed characters, a list of such texts, or nothing. Any other kind of value is refused. */
function match(value: unknown, pattern: RegExp, where: string): void {
  if (isEmpty(value)) return
  for (const item of Array.isArray(value) ? value : [value]) {
    if (typeof item !== 'string') throw new UnsafeSpecError(`${where} must be text`)
    if (!pattern.test(item)) throw new UnsafeSpecError(`${where} has characters that are not allowed: ${repr([...item].slice(0, 80).join(''))}`)
  }
}

/** A map from a name to a path, or to a literal number or boolean. */
function paths(value: unknown, where: string): void {
  if (isObject(value)) for (const item of Object.values(value)) paths(item, where)
  else if (!isScalar(value)) match(value, NAME, where)
}

/** The rule for the setting called `key`: its kind of value, and for names and references its characters. */
function checkSetting(key: string, item: unknown, here: string, where: string, inSchema: boolean): void {
  if (key === 'expr') {
    if (typeof item === 'string') checkExpression(item)
    else if (!isEmpty(item)) throw new UnsafeSpecError(`${here} must be text`)
  } else if (AGENT_FIELDS.has(key)) {
    // the top-level agents list holds the agents themselves
    if (key === 'agents' && !where && Array.isArray(item) && item.every(isObject)) return
    match(item, AGENT, here)
  } else if (key === 'type' && inSchema) match(item, NAME, here)
  else if (key === 'id' && where === 'agents') match(item, AGENT, here)
  else if (NAME_FIELDS.has(key)) {
    if (key === 'tools' && isObject(item)) return // the tool definitions, not a list of their ids
    if (key === 'wait_for' && isScalar(item)) return
    match(item, NAME, here)
  } else if (REF_FIELDS.has(key)) match(item, REF, here)
  else if (key === 'mcp_server_url') match(item, URL_PATTERN, here)
  else if (key === 'project') match(item, PROJECT, here)
  else if (PATH_MAPS.has(key) && !inSchema) {
    if (!isEmpty(item) && !isObject(item)) throw new UnsafeSpecError(`${here} must be an object`)
    paths(item, here)
  } else if (LINE_FIELDS.has(key) || TEXT_FIELDS.has(key)) {
    if (!isEmpty(item) && typeof item !== 'string') throw new UnsafeSpecError(`${here} must be text`)
  }
}

/** Harness settings are written into code as they are: only plain names are allowed as text. */
function checkHarnessConfig(config: Record<string, unknown>, where: string): void {
  for (const [setting, value] of Object.entries(config)) {
    const here = `${where}.${setting}`
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== null && typeof item === 'object') throw new UnsafeSpecError(`${here} must not be an object`)
      if (typeof item === 'string') match(item, NAME, here)
    }
  }
}

/** `named`: the keys of this object are names the author chose. `data`: this is the author's own data. */
function walk(value: unknown, where: string, inSchema: boolean, data: boolean, depth: number, named = false): unknown {
  if (depth > 40) throw new UnsafeSpecError('spec is nested too deeply')
  if (Array.isArray(value)) return value.map((item) => walk(item, where, inSchema, data, depth + 1))
  if (!isObject(value)) return value
  const result: [string, unknown][] = []
  for (const [key, item] of Object.entries(value)) {
    if (!KEY.test(key)) throw new UnsafeSpecError(`key has characters that are not allowed in ${where || 'spec'}: ${repr([...key].slice(0, 80).join(''))}`)
    const here = where ? `${where}.${key}` : key
    const schemaHere = inSchema || SCHEMA_FIELDS.has(key)
    const dataHere = data || (inSchema && SCHEMA_DATA.has(key)) || key === 'initial_inputs' || (key === 'config' && 'node_id' in value)
    if (!schemaHere && SINGLE_FIELDS.has(key) && (isObject(item) || Array.isArray(item))) throw new UnsafeSpecError(`${here} must be a single value`)
    // inside the author's data only what is text is held to the rules of its key
    if (!named && (!data || (typeof item === 'string' && !PATH_MAPS.has(key)))) checkSetting(key, item, here, where, schemaHere)
    if (!schemaHere && !named) {
      if ((NUMBER_FIELDS.has(key) || key.startsWith('max_')) && !(isEmpty(item) || isScalar(item))) throw new UnsafeSpecError(`${here} must be a number`)
      const boolean = BOOLEAN_FIELDS.has(key) || key.startsWith('show_') || key.startsWith('require_') || key === 'read_only'
      if (boolean && !(isEmpty(item) || typeof item === 'boolean')) throw new UnsafeSpecError(`${here} must be true or false`)
    }
    if (key === 'harness_config' && !named && !isEmpty(item)) {
      if (!isObject(item)) throw new UnsafeSpecError(`${here} must be an object`)
      checkHarnessConfig(item, here)
    }
    // transform mappings name where to read from and write to
    if (key === 'mapping' && Array.isArray(item)) {
      for (const entry of item) if (isObject(entry)) paths(Object.fromEntries(['from', 'to'].filter((k) => k in entry).map((k) => [k, entry[k]])), here)
    }
    if (key === 'prompt_ref' && isObject(item) && 'version' in item && !(item['version'] === null || typeof item['version'] === 'boolean' || Number.isInteger(item['version']))) {
      throw new UnsafeSpecError(`${here}.version must be a number`)
    }
    if (LINE_FIELDS.has(key) && typeof item === 'string') {
      result.push([key, singleLine(item)])
      continue
    }
    // the keys of a named map, and of a schema written as a plain {field: ...} map, are not settings
    const entriesNamed = !named && (NAMED_MAPS.has(key) || PATH_MAPS.has(key) || (SCHEMA_FIELDS.has(key) && isObject(item) && !('type' in item || 'properties' in item)))
    result.push([key, walk(item, here, schemaHere, dataHere, depth + 1, entriesNamed)])
  }
  return Object.fromEntries(result)
}

/** A copy of the spec that is safe to write code from; throws UnsafeSpecError otherwise. */
export function prepareForCodegen(spec: RawSpec): RawSpec {
  if (!isObject(spec)) throw new UnsafeSpecError('spec must be a JSON object')
  return walk(spec, '', false, false, 0) as RawSpec
}
