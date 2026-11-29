// Compiles a FlowSpec to CrewAI Python code.
// The golden files in adapter/tests/exports/golden/crewai/ hold its output for every test flow.
//
// The input is the spec as written, not as a schema would normalise it: a missing key and a key with a default are
// different things to the generated code, so the compiler reads it the way the Python did. Where the Python raised on
// a value of the wrong kind, this raises SpecError; the helpers below say which kinds Python would have taken.
import { checkShape, SpecError } from './check-shape.js'
import { prepareForCodegen } from './codegen-guard.js'
import { parseExpression, toPython } from './expression.js'
import { get, isName, truthy } from './python.js'
import type { CompileResult, RawSpec } from './types.js'

type Node = any
type Dict = Record<string, unknown>

export const ADAPTER_VERSION = '0.2.0'
export const CREWAI_MIN = '>=1.0.0'

// ─── Python behaviour ─────────────────────────────────────────────────────────
// repr() and str() are local: unlike the shared ones they escape every character Python calls unprintable (a
// non-breaking space in a prompt is common) and write small floats the Python way.

const UNPRINTABLE = /[\p{C}\p{Z}]/u

function reprString(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'"
  let out = ''
  for (const c of text) {
    const code = c.codePointAt(0) as number
    const hex = (width: number) => code.toString(16).padStart(width, '0')
    if (c === '\\' || c === quote) out += `\\${c}`
    else if (c === '\n') out += '\\n'
    else if (c === '\r') out += '\\r'
    else if (c === '\t') out += '\\t'
    else if (c !== ' ' && UNPRINTABLE.test(c)) out += code <= 0xff ? `\\x${hex(2)}` : code <= 0xffff ? `\\u${hex(4)}` : `\\U${hex(8)}`
    else out += c
  }
  return `${quote}${out}${quote}`
}

function reprNumber(value: number): string {
  if (value !== 0 && Math.abs(value) < 1e-4) return value.toExponential().replace(/e-(\d)$/, 'e-0$1')
  return String(value)
}

/** repr(): how Python writes a value as source text. */
function repr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'string') return reprString(value)
  if (typeof value === 'number') return reprNumber(value)
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`
  return `{${Object.entries(value as Dict).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(', ')}}`
}

/** str(): what an f-string writes. */
const str = (value: unknown): string => (typeof value === 'string' ? value : repr(value))

const isDict = (value: unknown): value is Dict => value !== null && typeof value === 'object' && !Array.isArray(value)

/** A value Python calls .get() or .keys() on. */
function dict(value: unknown, where: string): Dict {
  if (!isDict(value)) throw new SpecError(`${where} must be an object`)
  return value
}

/** `value or {}`, then used as a dict. */
const dictOrEmpty = (value: unknown, where: string): Dict => (truthy(value) ? dict(value, where) : {})

/** What `for x in value` visits: items of a list, characters of a string, keys of a dict. */
function items(value: unknown, where: string): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return Array.from(value)
  if (isDict(value)) return Object.keys(value)
  throw new SpecError(`${where} must be a list`)
}

/** A value used as a dict key or set member: lists and objects cannot be, and True equals 1. */
function key(value: unknown, where: string): unknown {
  if (value !== null && typeof value === 'object') throw new SpecError(`${where} must be a single value`)
  return typeof value === 'boolean' ? Number(value) : value
}

/** `mapping.get(name, {})` where the name comes from the spec and need not be text. */
function entry(mapping: Dict, name: unknown, where: string): Dict {
  key(name, where)
  return dict(typeof name === 'string' ? get<unknown>(mapping, name, {}) : {}, `the entry ${where} names`)
}

/** `part in value`. */
function contains(value: unknown, part: string, where: string): boolean {
  if (typeof value === 'string' || Array.isArray(value)) return value.includes(part)
  if (isDict(value)) return Object.prototype.hasOwnProperty.call(value, part)
  throw new SpecError(`${where} must be text`)
}

/** A value Python needs to be a str: concatenation, .split(), re functions, str.join. */
function text(value: unknown, where: string): string {
  if (typeof value !== 'string') throw new SpecError(`${where} must be text`)
  return value
}

/** `' Stored in state.' + value if value else ''`. */
const storedIn = (value: unknown, where: string): string => (truthy(value) ? ' Stored in state.' + text(value, where) : '')

// ─── Utilities ────────────────────────────────────────────────────────────────

/** Any node or agent id as a Python identifier. */
export function safeId(id: unknown): string {
  const cleaned = items(id, 'an id')
    .map((c) => (c === '_' || /^[\p{L}\p{N}]+$/u.test(text(c, 'an id')) ? c : '_'))
    .join('')
  return cleaned.replace(/^[0-9]+/, '') || '_node'
}

/** Names the generated module uses itself; a variable of the same name would replace them. */
const TAKEN = new Set(
  'Agent Task Crew Process LLM BaseTool os crew _executor _executor_model _inputs _sub _make_llm bool dict float int list str type'.split(' '),
)

/** The variable an agent or tool is held in: its id, with `_` added when Python or the module already uses the word. */
function varName(id: unknown): string {
  const name = safeId(id)
  return isName(name) && !TAKEN.has(name) ? name : `${name}_`
}

/** str.capitalize(); tool and store ids are ASCII (codegen guard). */
const capitalize = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1).toLowerCase()

/** `{{$.state.key}}` templates as the `{key}` placeholders CrewAI fills in. */
const crewaiTemplate = (value: unknown, where: string) => text(value, where).replace(/\{\{\$\.state\.([^}]+)\}\}/g, '{$1}')

/** `"module:function"` split at the last colon; a bare module gets the default function. */
function fnRefParts(fnRef: unknown, fallback = 'transform'): [unknown, string] {
  if (!contains(fnRef, ':', 'fn_ref')) return [fnRef, fallback]
  const ref = text(fnRef, 'fn_ref')
  const at = ref.lastIndexOf(':')
  return [ref.slice(0, at), ref.slice(at + 1)]
}

const isFnRefTransform = (n: Node): boolean =>
  get(n, 'type', null) === 'transform' && get(n, 'mode', null) === 'fn_ref' && truthy(get(n, 'fn_ref', null))

const hasFnRefs = (spec: RawSpec): boolean => get<Node[]>(spec, 'nodes', []).some(isFnRefTransform)

const harnessMetaEnabled = (spec: RawSpec): boolean =>
  truthy(get(dictOrEmpty(get(spec, 'harness_meta', null), 'spec.harness_meta'), 'enabled', null))

const edgeFrom = (e: any): unknown => get(e, 'from', get(e, 'source', ''))
const edgeTo = (e: any): unknown => get(e, 'to', get(e, 'target', ''))

// ─── Graph ────────────────────────────────────────────────────────────────────

/** Kahn's topological sort; nodes in a cycle follow in the order they are written. */
function topoSort(nodes: Node[], edges: any[]): Node[] {
  const byId = new Map<unknown, Node>(nodes.map((n) => [n.id, n]))
  const inDegree = new Map<unknown, number>(nodes.map((n) => [n.id, 0]))
  const adjacent = new Map<unknown, unknown[]>()
  for (const e of edges) {
    const from = edgeFrom(e)
    const to = edgeTo(e)
    // `to` is only looked up (and so only has to be a single value) when `from` is a node
    if (byId.has(key(from, 'edge.from')) && byId.has(key(to, 'edge.to'))) {
      adjacent.set(from, [...(adjacent.get(from) ?? []), to])
      inDegree.set(to, (inDegree.get(to) as number) + 1)
    }
  }
  const queue = [...inDegree].filter(([, d]) => d === 0).map(([id]) => id)
  const order: unknown[] = []
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    order.push(id)
    for (const to of adjacent.get(id) ?? []) {
      inDegree.set(to, (inDegree.get(to) as number) - 1)
      if (inDegree.get(to) === 0) queue.push(to)
    }
  }
  const seen = new Set(order)
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id)
  return order.map((id) => byId.get(id))
}

/** IDs of the nodes a parallel_fork points at directly. */
function parallelTargets(spec: RawSpec): Set<unknown> {
  const forks = new Set<unknown>(get<Node[]>(spec, 'nodes', []).filter((n) => n.type === 'parallel_fork').map((n) => n.id))
  const out = new Set<unknown>()
  for (const e of get<any[]>(spec, 'edges', [])) {
    if (forks.has(key(edgeFrom(e), 'edge.from'))) out.add(key(edgeTo(e), 'edge.to'))
  }
  return out
}

/** node id → the context_from ids on its incoming edges. */
function contextMap(edges: any[]): Map<unknown, unknown[]> {
  const context = new Map<unknown, unknown[]>()
  for (const e of edges) {
    const from = get<unknown>(e, 'context_from', [])
    const to = edgeTo(e)
    if (truthy(from) && truthy(to)) {
      const target = key(to, 'edge.to')
      context.set(target, [...(context.get(target) ?? []), ...items(from, 'edge.context_from')])
    }
  }
  return context
}

/** output_key / output_field → the node that produces it. */
function outputKeyToNode(nodes: Node[]): Map<unknown, string> {
  const mapping = new Map<unknown, string>()
  for (const n of nodes) {
    const output = get(n, 'type', null) === 'agent_role'
      ? get(dictOrEmpty(get(n, 'config', null), 'node.config'), 'output_field', null)
      : get(n, 'output_key', null)
    if (truthy(output)) mapping.set(key(output, 'output_key'), n.id)
  }
  return mapping
}

/** The nodes whose output this node's templates mention. */
function inferContext(node: Node, outputs: Map<unknown, string>): string[] {
  const templates: unknown[] = []
  if (node.type === 'llm_call') templates.push(get(node, 'prompt_template', ''), get(node, 'system_prompt', ''))
  else if (node.type === 'agent_role') templates.push(get(dictOrEmpty(get(node, 'config', null), 'node.config'), 'task_description', ''))

  const refs: string[] = []
  for (const template of templates) {
    for (const match of text(template, 'a template').matchAll(/\{\{\$\.state\.([\p{L}\p{N}_]+)/gu)) {
      const id = outputs.get(match[1])
      if (id !== undefined && id !== node.id && !refs.includes(id)) refs.push(id)
    }
  }
  return refs
}

// ─── Sections ─────────────────────────────────────────────────────────────────

/** The shared flow state and fn_ref helpers of hybrid mode. */
const STATE_HEADER = `# ─── Hybrid state threading ─────────────────────────────────────────────────
# _flow_state is shared between Python fn_ref transforms and the CrewAI Crew.
# Pre-crew fn_refs run at exec() time; the Crew then sees the enriched state.
import json as _js
import importlib as _imp
import re as _re_s

_flow_state: dict = dict(_inputs)

def _sub_state(s: str) -> str:
    """Substitute {key} and {key.subkey} from _flow_state (superset of _inputs, enriched by fn_refs)."""
    if not s or '{' not in s:
        return s
    for _k, _v in _flow_state.items():
        if _v is None:
            continue
        if isinstance(_v, dict):
            # Resolve {k.subkey} dotted paths (e.g. {parking_slot.max_turns})
            for _nk, _nv in _v.items():
                _nv_s = str(_nv) if not isinstance(_nv, (dict, list)) else _js.dumps(_nv)
                s = s.replace('{' + _k + '.' + _nk + '}', _nv_s)
            # Render the whole dict as JSON for {k} (more useful than empty string)
            s = s.replace('{' + _k + '}', _js.dumps(_v))
        elif isinstance(_v, list):
            s = s.replace('{' + _k + '}', _js.dumps(_v))
        else:
            s = s.replace('{' + _k + '}', str(_v))
    # Remove any remaining unresolved {key} or {key.subkey} placeholders
    s = _re_s.sub(r'\\{[a-zA-Z_][a-zA-Z0-9_.]*\\}', '', s)
    return s

def _fn_ref(module: str, fn: str) -> None:
    """Import module.fn, call with _flow_state, merge dict result back."""
    global _flow_state
    try:
        _mod = _imp.import_module(module)
        _res = _mod.__dict__[fn](dict(_flow_state))
        if isinstance(_res, dict):
            _flow_state.update(_res)
    except Exception as _e:
        _flow_state.setdefault('_fn_ref_errors', []).append(
            f'{module}:{fn} -> {type(_e).__name__}: {_e}'
        )

def _eval_cond(expr: str) -> bool:
    """Evaluate a condition, written out as Python by the compiler, against _flow_state."""
    def _resolve(path: str):
        path = path.removeprefix('$.state.').removeprefix('$.')
        val = _flow_state
        for p in path.split('.'):
            val = val.get(p) if isinstance(val, dict) else None
        return val
    try:
        return bool(eval(expr, {"__builtins__": {}, "_resolve": _resolve}))
    except Exception:
        return False
`

const HARNESS_PREAMBLE = `# ─── Harness state ───────────────────────────────────────────────────────────
import sys as _sys, pathlib as _pl, os as _os
# __file__ is undefined when code is exec()'d — fall back to cwd (/app in container)
_sys.path.insert(0, str(_pl.Path(globals().get('__file__') or _os.getcwd()).resolve().parent
                        if globals().get('__file__') else _os.getcwd()))
from harness.runtime import build_harness_run_state as _build_harness_run_state

# HarnessRunState, seeded the way the TS initializeHarness seeds a run
_harness_state = _build_harness_run_state(os.environ.get("HARNESS_RUN_ID", "run-1"))

try:
    from harness.process_tools import list_processes as _list_processes
    from harness.process_tools import load_process as _load_process
    from harness.process_tools import get_current_step as _get_current_step
    from harness.process_tools import complete_step as _complete_step
    from harness.process_registry import DEFAULT_REGISTRY as _concept_registry
    def list_processes(): return _list_processes(_concept_registry)
    def load_process(concept_id): return _load_process(concept_id, _harness_state.task_graph, _concept_registry)
    def get_current_step(): return _get_current_step(_harness_state.task_graph)
    def complete_step(step_id): return _complete_step(step_id, _harness_state.task_graph)
except ImportError:
    pass

`

function header(spec: RawSpec): string {
  const name = str(get(spec, 'name', get(spec, 'id', 'unknown')))
  const fid = str(get(spec, 'id', 'unknown'))
  const nc = get<unknown[]>(spec, 'nodes', []).length
  const ec = get<unknown[]>(spec, 'edges', []).length
  return `"""
CrewAI code generated by buildaharness-adapter v${ADAPTER_VERSION}
Flow   : ${name}  (${fid})
Nodes  : ${nc}  |  Edges: ${ec}
Requires: crewai${CREWAI_MIN}
"""

from crewai import Agent, Task, Crew, Process, LLM
from crewai.tools import BaseTool
import os
# crewai 1.x: ShortTermMemory/LongTermMemory/EntityMemory/UserMemory were
# removed.  Enable memory via Crew(memory=True); see gen_crew() below.


def _make_llm(model: str):
    """Return an LLM object with Ollama routing when OPENAI_BASE_URL is set, else model string."""
    _base_url = os.environ.get("OPENAI_BASE_URL", "")
    _api_key  = os.environ.get("OPENAI_API_KEY", "")
    if _base_url:
        return LLM(model=model, base_url=_base_url, api_key=_api_key or "ollama", timeout=300)
    return model or None
# _inputs is injected into this namespace by run_api before exec().
# The try/except guard preserves the injected value; standalone runs fall back to {}.
# _sub() resolves {key} placeholders (produced by crewai_template from {{$.state.key}})
# at task-creation time so the LLM never sees an unresolved placeholder.
try:
    _inputs
except NameError:
    _inputs = {}

def _sub(s: str) -> str:
    if not s or '{' not in s:
        return s
    for _k, _v in _inputs.items():
        s = s.replace('{' + _k + '}', str(_v))
    # Remove any remaining unresolved {key} placeholders — these come from
    # intermediate state fields (e.g. formatted_context, retrieved_chunks)
    # that are populated mid-run and are not available at crew.kickoff() time.
    import re as _re2
    s = _re2.sub('[{][a-zA-Z_][a-zA-Z0-9_]*[}]', '', s)
    return s
`
}

/** Built-in tools: tool id → [import line, the code that defines it]. */
const BUILTIN_TOOLS = new Map<string, [string, string]>([
  ['web_search', [
    'from ddgs import DDGS as _DDGS',
    [
      'class _WebSearchTool(BaseTool):',
      '    name: str = "web_search"',
      '    description: str = "Search the web for recent information on a topic"',
      '    def _run(self, query: str) -> str:',
      '        results = _DDGS().text(query, max_results=5)',
      "        parts = [r.get('title', '') + ': ' + r.get('body', '') for r in (results or [])]",
      "        return '\\n'.join(parts) or 'No results.'",
      'web_search = _WebSearchTool()',
    ].join('\n'),
  ]],
])

const PY_TYPES = new Map<unknown, string>([
  ['string', 'str'],
  ['integer', 'int'],
  ['number', 'float'],
  ['boolean', 'bool'],
])

/** A source=local tool with tool_ref 'module:function': [import lines, body lines]. */
function localTool(tid: string, tool: Dict): [string[], string[]] {
  const [modulePart, run] = fnRefParts(text(get(tool, 'tool_ref', ''), 'tool.tool_ref'), 'run')
  const module = str(modulePart)
  const vid = safeId(tid)
  const instance = varName(tid)
  const clsName = `_${capitalize(vid)}Tool`
  const desc = get<unknown>(tool, 'description', tid)
  const inputSchema = dictOrEmpty(get(tool, 'input_schema', null), 'tool.input_schema')

  const imports: string[] = []
  const body: string[] = []

  if (truthy(inputSchema)) {
    const schemaCls = `_${capitalize(vid)}Input`
    imports.push('from pydantic import BaseModel as _BM', 'from typing import Optional as _Opt, List as _List')
    body.push(`class ${schemaCls}(_BM):`)
    // _run is called by keyword; the arguments with a default have to come last
    const required: string[] = []
    const optional: string[] = []
    const fieldNames = Object.keys(inputSchema)
    for (const [fname, definition] of Object.entries(inputSchema)) {
      const fdef: Dict = isDict(definition) ? definition : {}
      const ftype = get<unknown>(fdef, 'type', 'string')
      if (ftype === 'array') {
        const itemType = get<unknown>(dictOrEmpty(get(fdef, 'items', null), 'input_schema items'), 'type', 'string')
        const item_t = PY_TYPES.get(key(itemType, 'input_schema items.type')) ?? 'str'
        body.push(`    ${fname}: _Opt[_List[${item_t}]] = None`)
        optional.push(`${fname}=None`)
      } else {
        const py_t = PY_TYPES.get(key(ftype, 'input_schema type')) ?? 'str'
        body.push(`    ${fname}: ${py_t}`)
        required.push(fname)
      }
    }
    const kwExpr = '{' + fieldNames.map((f) => `${repr(f)}: ${f}`).join(', ') + '}'
    body.push(
      `class ${clsName}(BaseTool):`,
      `    name: str = ${repr(tid)}`,
      `    description: str = ${repr(desc)}`,
      `    args_schema: type[_BM] = ${schemaCls}`,
      `    def _run(self, ${[...required, ...optional].join(', ')}) -> str:`,
      '        import json as _json',
      `        from ${module} import ${run} as _fn`,
      `        _kw = ${kwExpr}`,
      '        return _json.dumps(_fn(**{k: v for k, v in _kw.items() if v is not None}))',
      `${instance} = ${clsName}()`,
    )
  } else {
    body.push(
      `class ${clsName}(BaseTool):`,
      `    name: str = ${repr(tid)}`,
      `    description: str = ${repr(desc)}`,
      '    def _run(self, query: str) -> str:',
      '        import json as _json',
      `        from ${module} import ${run} as _fn`,
      '        return _json.dumps(_fn(query))',
      `${instance} = ${clsName}()`,
    )
  }
  return [imports, body]
}

/** The memory stores as [id, definition] pairs; every definition has to be an object. */
const memoryStores = (spec: RawSpec): [string, Dict][] =>
  Object.entries(dictOrEmpty(get(spec, 'memory_stores', null), 'spec.memory_stores')).map(([id, store]) => [id, dict(store, 'a memory store')])

const qdrantStores = (spec: RawSpec) => memoryStores(spec).filter(([, store]) => get(store, 'backend', null) === 'qdrant')

/** A BaseTool subclass for every Qdrant-backed memory store. */
function qdrantTools(spec: RawSpec): string {
  const lines: string[] = ['from qdrant_client import QdrantClient as _QdrantClient', 'from langchain_openai import OpenAIEmbeddings as _OAIEmb', '']
  for (const [store_id, store] of qdrantStores(spec)) {
    const emb_model = get<unknown>(store, 'embedding_model', 'nomic-embed-text')
    const top_k = get<unknown>(store, 'top_k', 5)
    const clsName = `_${capitalize(safeId(store_id))}SearchTool`
    const inst_name = `${safeId(store_id)}_search_tool`
    lines.push(
      `class ${clsName}(BaseTool):`,
      `    name: str = "${str(store_id)}_search"`,
      `    description: str = "Semantic search over the ${str(store_id)} knowledge base. Input: a plain-text query string."`,
      '    def _run(self, query: str) -> str:',
      "        _base = os.environ.get('EMBED_BASE_URL') or os.environ.get('OPENAI_BASE_URL', '')",
      "        _key  = os.environ.get('OPENAI_API_KEY', 'ollama')",
      `        _emb  = _OAIEmb(model=${repr(emb_model)}, base_url=_base or None, api_key=_key)`,
      '        _vec  = _emb.embed_query(query)',
      "        _cli  = _QdrantClient(url=os.environ.get('QDRANT_URL', 'http://localhost:6333'))",
      '        try:',
      '            # qdrant-client 1.x: search() removed; use query_points()',
      `            _res = _cli.query_points(collection_name=${repr(store_id)}, query=_vec,`,
      `                                     limit=${str(top_k)}, with_payload=True)`,
      '            _hits = _res.points',
      '        except Exception as _e:',
      '            _s = str(_e)',
      "            if getattr(_e, 'status_code', None) == 404 or \"doesn't exist\" in _s or 'Not found' in _s:",
      "                return 'No relevant results found.'",
      '            raise',
      "        parts = [h.payload.get('text', '') for h in _hits if h.payload]",
      "        return '\\n\\n'.join(parts) or 'No relevant results found.'",
      '',
      `${inst_name} = ${clsName}()`,
      '',
    )
  }
  return lines.join('\n')
}

function tools(spec: RawSpec): string {
  const defined = get<unknown>(spec, 'tools', {})
  const hasQdrant = qdrantStores(spec).length > 0
  if (!truthy(defined) && !hasQdrant) return "# (no tools defined)\n"

  const imports: string[] = []
  const body: string[] = ['# ─── Tools ──────────────────────────────────────────────────────────────────', '']
  for (const [tid, definition] of Object.entries(dict(defined, 'spec.tools'))) {
    const tool = dict(definition, 'a tool')
    const vid = safeId(tid)
    const desc = get<unknown>(tool, 'description', tid)
    const ref = get<unknown>(tool, 'tool_ref', tid)
    const builtin = BUILTIN_TOOLS.get(tid)
    if (builtin) {
      const [importLine, instance] = builtin
      imports.push(importLine)
      body.push(`# tool_ref: ${str(ref)}`, instance, '')
    } else if (get(tool, 'source', null) === 'local' && contains(ref, ':', 'tool.tool_ref')) {
      const [localImports, localBody] = localTool(tid, tool)
      imports.push(...localImports)
      body.push(`# tool_ref: ${str(ref)} (local)`, ...localBody, '')
    } else {
      body.push(
        `# tool_ref: ${str(ref)}`,
        '# Stub — replace _run with real logic.',
        `class _${capitalize(vid)}Tool(BaseTool):`,
        `    name: str = ${repr(tid)}`,
        `    description: str = ${repr(desc)}`,
        '    def _run(self, query: str) -> str:',
        `        raise NotImplementedError(${repr(`Implement ${tid}`)})`,
        '',
        `${varName(tid)} = _${capitalize(vid)}Tool()`,
        '',
      )
    }
  }
  const prefix = hasQdrant ? qdrantTools(spec) : ''
  return prefix + [...imports, ...(imports.length ? [''] : []), ...body].join('\n')
}

function agents(spec: RawSpec): string {
  const defined = get<Node[]>(spec, 'agents', [])
  const toolIds = new Set<unknown>(Object.keys(dict(get(spec, 'tools', {}), 'spec.tools')))
  const modelDefault = get<unknown>(dictOrEmpty(get(spec, 'model_defaults', null), 'spec.model_defaults'), 'model', 'gpt-4o-mini')
  const qdrantInstances = qdrantStores(spec).map(([sid]) => `${safeId(sid)}_search_tool`)

  const lines: string[] = ['# ─── Agents ─────────────────────────────────────────────────────────────────', '']

  for (const a of defined) {
    const vid = varName(a.id)
    const role = get<unknown>(a, 'role', a.id)
    const backstory = get<unknown>(a, 'backstory', '')
    const goal = get<unknown>(a, 'goal', '')
    const model = get<unknown>(a, 'model', '')
    const agentTools = items(get(a, 'tools', []), 'agent.tools').filter((t) => toolIds.has(key(t, 'agent.tools')))
    const memory = get<unknown>(a, 'memory_config', {})
    const useMemory = truthy(memory) && Object.values(dict(memory, 'agent.memory_config')).some(truthy)
    const max_iter = get<unknown>(a, 'max_iter', 10)
    const allow_d = get<unknown>(a, 'allow_delegation', false)

    lines.push(`${vid} = Agent(`)
    lines.push(`    role=${repr(role)},`)
    lines.push(`    backstory=${repr(backstory)},`)
    lines.push(`    goal=${repr(goal)},`)
    const effective_model = truthy(model) ? model : modelDefault
    if (truthy(effective_model)) lines.push(`    llm=_make_llm(${repr(effective_model)}),`)
    if (agentTools.length) lines.push(`    tools=[${agentTools.map(varName).join(', ')}],`)
    if (useMemory) lines.push('    memory=True,')
    lines.push(`    max_iter=${str(max_iter)},`)
    lines.push(`    allow_delegation=${str(allow_d)},`)
    lines.push('    verbose=True,')
    lines.push(')')
    lines.push('')
  }

  lines.push(
    '# Generic executor for non-agent nodes (llm_call, tool_invoke, transform, etc.)',
    '# CREWAI_EXECUTOR_MODEL overrides the spec model for the executor only —',
    '# use a smaller/faster model (e.g. mistral) to speed up classification tasks.',
    "_executor_model = os.environ.get('CREWAI_EXECUTOR_MODEL') or " + repr(modelDefault),
    '_executor = Agent(',
    '    role="Executor",',
    '    backstory="A general-purpose executor that runs non-agent workflow steps.",',
    '    goal="Complete the assigned step accurately and concisely.",',
    '    llm=_make_llm(_executor_model),',
    '    max_iter=1,',
  )
  if (qdrantInstances.length) lines.push(`    tools=[${qdrantInstances.join(', ')}],`)
  lines.push('    verbose=False,', ')', '')
  return lines.join('\n')
}

/** Harness node types (adapter/harness/node_compilers.py) → the description of the Task that stands for one. */
const HARNESS_DESCRIPTIONS = new Map<string, (nid: string) => string>([
  ['gather_evidence', (nid) => `Execute gather_evidence harness node '${nid}': collect tool output into the evidence store.`],
  ['apply_tool_reliability', (nid) => `Execute apply_tool_reliability harness node '${nid}': cap evidence reliability by tool envelope.`],
  ['update_world_model', (nid) => `Execute update_world_model harness node '${nid}': integrate evidence and recompute belief health.`],
  ['world_model', (nid) => `Execute world_model harness node '${nid}': snapshot current world model for canvas display.`],
  ['hypothesis_set', (nid) => `Execute hypothesis_set harness node '${nid}': generate and score hypotheses from evidence.`],
  ['control_state', (nid) => `Execute control_state harness node '${nid}': resolve control state from diagnostics.`],
  ['task_graph_node', (nid) => `Execute task_graph_node harness node '${nid}': validate task graph and select next task.`],
  ['verification_gate', (nid) => `Execute verification_gate harness node '${nid}': run multi-layer verification on the result.`],
  ['recovery_node', (nid) => `Execute recovery_node harness node '${nid}': initialise recovery strategy state.`],
  ['evidence_store_node', (nid) => `Execute evidence_store_node harness node '${nid}': initialise evidence store and tool manifest.`],
  ['experience_store_node', (nid) => `Execute experience_store_node harness node '${nid}': warm-start from prior experience.`],
  ['reviewer_pass', (nid) => `Execute reviewer_pass harness node '${nid}': adversarial reviewer pass and propagation queue drain.`],
  ['process_concept', (nid) => `Execute process_concept harness node '${nid}': seed task graph from process concept.`],
])

/** A branch condition as the Python that _eval_cond runs. */
function pythonCondition(cond: Record<string, unknown>): string {
  const parsed = parseExpression(text(get(cond, 'expr', ''), 'condition.expr'))
  const lookup = (path: string) => `_resolve(${repr(path)})`
  if (!parsed) return 'True'
  if (parsed.kind !== 'path') return toPython(parsed, lookup)
  const lhs = lookup(parsed.text)
  const own = (name: string) => Object.prototype.hasOwnProperty.call(cond, name)
  // a path alone is compared with op and value; with neither, it is true when the value is
  if (!own('op') && !own('value')) return lhs
  const op = String(get(cond, 'op', 'eq'))
  const value = repr(get<unknown>(cond, 'value', ''))
  if (op === 'exists') return `${lhs} is not None`
  if (op === 'contains') return `${value} in (${lhs} or '')`
  const sign = ({ neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' } as Record<string, string>)[op] ?? '=='
  return `${lhs} ${sign} ${value}`
}

/** The field name at the end of a `$.state.<key>` expression. */
function lastSegment(expression: unknown, where: string): unknown {
  if (contains(expression, '.', where)) return text(expression, where).split('.').pop()
  return truthy(expression) ? expression : ''
}

/** `deferred` collects the hybrid steps that have to run after the Crew, for postCrew(). */
function tasks(spec: RawSpec, sortedNodes: Node[], warnings: string[], hybrid: boolean, deferred: string[]): string {
  const agentIds = new Set<unknown>(get<Node[]>(spec, 'agents', []).map((a) => key(a.id, 'agent.id')))
  const parallel = parallelTargets(spec)
  const contexts = contextMap(get<any[]>(spec, 'edges', []))
  const outputs = outputKeyToNode(get<Node[]>(spec, 'nodes', []))
  const stores = () => dictOrEmpty(get(spec, 'memory_stores', null), 'spec.memory_stores')

  const lines: string[] = ['# ─── Tasks ──────────────────────────────────────────────────────────────────', '# Ordered by execution sequence (topological sort of spec edges).', '']

  // Hybrid steps run when the module is loaded, before the Crew. From the first fn_ref that follows the first agent_role
  // on, fn_refs, memory writes and conditions wait until the Crew has answered, so that each runs once and sees it.
  const firstAgent = sortedNodes.findIndex((n) => n.type === 'agent_role')
  let deferring = false

  for (const [index, node] of sortedNodes.entries()) {
    if (hybrid && firstAgent !== -1 && index > firstAgent && isFnRefTransform(node)) deferring = true
    /** Where this node's hybrid Python goes. */
    const python = (type: string): string[] => {
      if (!deferring) return lines
      lines.push(`# ${node.id} (${type}) — runs in _post_crew(), after the Crew`, '')
      deferred.push(`# ${node.id} (${type})`)
      return deferred
    }
    const ntype: string = node.type
    const nid: string = node.id
    const vid = safeId(nid)
    const context = contexts.get(nid) ?? []
    const isParallel = parallel.has(nid)

    if (ntype === 'input' || ntype === 'output' || ntype === 'annotation') {
      lines.push(`# '${nid}' (${ntype}) — no Task needed`)
      continue
    }

    if (ntype === 'parallel_fork') {
      const tgts = get<unknown>(node, 'targets', [])
      lines.push(`# parallel_fork '${nid}' — downstream tasks have async_execution=True`)
      lines.push(`# targets: ${str(tgts)}`)
      lines.push('')
      continue
    }

    /** Explicit context_from edges, then what the templates mention. */
    const mergedContext = (): unknown[] => {
      const inferred = inferContext(node, outputs)
      const all = [...context, ...inferred.filter((c) => !context.includes(c))]
      return [...new Map(all.map((c) => [key(c, 'edge.context_from'), c])).values()]
    }
    const contextLine = (ids: unknown[]) => {
      const ctx_vars = ids.map((c) => `task_${safeId(c)}`).join(', ')
      return `    context=[${ctx_vars}],`
    }

    // ── harness node types ───────────────────────────────────────────────
    const harness = HARNESS_DESCRIPTIONS.get(ntype)
    if (harness) {
      if (hybrid) {
        // Python no-ops: their state is threaded through _flow_state, no LLM call is needed
        lines.push(`# harness node: ${nid} (${ntype}) — Python no-op in hybrid mode`, '# (harness logic handled by pre/post-crew fn_ref transforms)', '')
        continue
      }
      const desc = harness(nid)
      const expected = `Harness ${ntype} node executed; state updated in _harness_state.`
      const merged = mergedContext()
      lines.push(`task_${vid} = Task(`)
      lines.push(`    description=${repr(desc)},`)
      lines.push(`    expected_output=${repr(expected)},`)
      lines.push('    agent=_executor,')
      lines.push('    # harness node — executed via Python harness middleware')
      if (isParallel) lines.push('    async_execution=True,  # parallel_fork branch')
      if (merged.length) lines.push(contextLine(merged))
      lines.push(')')
      lines.push('')
      continue
    }

    const merged = mergedContext()

    const emitTask = (description: unknown, expected_output: unknown, agentVar: string, extra: string[] = []) => {
      lines.push(`task_${vid} = Task(`)
      // in hybrid mode _sub_state, which the fn_ref transforms have enriched
      const subFn = hybrid ? '_sub_state' : '_sub'
      const desc_expr = contains(description, '{', 'a task description') ? `${subFn}(${repr(description)})` : repr(description)
      lines.push(`    description=${desc_expr},`)
      lines.push(`    expected_output=${repr(expected_output)},`)
      lines.push(`    agent=${agentVar},`)
      if (isParallel && !hybrid) lines.push('    async_execution=True,  # parallel_fork branch')
      lines.push(...extra.map((ln) => `    ${ln}`))
      // in hybrid mode dependencies are threaded through _flow_state, not Task.context
      if (merged.length && !hybrid) lines.push(contextLine(merged))
      lines.push(')')
      lines.push('')
    }

    if (ntype === 'agent_role') {
      const cfg = dict(get(node, 'config', {}), 'node.config')
      const agent_ref = get<unknown>(cfg, 'agent_ref', '')
      const known = agentIds.has(key(agent_ref, 'config.agent_ref'))
      const agentVar = known ? varName(agent_ref) : '_executor'
      if (truthy(agent_ref) && !known) warnings.push(`agent_role '${nid}': agent_ref '${str(agent_ref)}' not in agents[]`)

      const taskDesc = crewaiTemplate(get(cfg, 'task_description', 'Execute agent task.'), 'config.task_description')
      const expected = get<unknown>(cfg, 'expected_output', 'Task result.')
      const out_field = get<unknown>(cfg, 'output_field', '')
      const humanInput = get<unknown>(cfg, 'tool_approval', 'auto') === 'human'

      const extra: string[] = []
      if (truthy(out_field)) extra.push(`# output_field=${repr(out_field)} — capture via callback or post-process`)
      if (humanInput) extra.push('human_input=True,  # tool_approval=human')
      emitTask(taskDesc, expected, agentVar, extra)
      continue
    }

    if (ntype === 'agent_debate') {
      const cfg = dict(get(node, 'config', {}), 'node.config')
      const a_refs = get<unknown>(cfg, 'agents', [])
      const max_rounds = get<unknown>(cfg, 'max_rounds', 10)
      const out_field = get<unknown>(cfg, 'output_field', '')
      const a_vars = items(a_refs, 'config.agents')
        .filter((a) => agentIds.has(key(a, 'config.agents')))
        .map((a) => `[${varName(a)}]`)
        .join(' + ')
      lines.push(
        `# agent_debate '${nid}' — synthesised as an inner sequential Crew`,
        '# (CrewAI has no native GroupChat; production should use a loop)',
        `_debate_crew_${vid} = Crew(`,
        `    agents=${a_vars || '[]'},`,
        '    tasks=[],  # populate debate turn tasks at runtime',
        '    process=Process.sequential,',
        '    verbose=True,',
        `    # max_rounds=${str(max_rounds)}`,
        ')',
      )
      emitTask(`Orchestrate a ${str(max_rounds)}-round debate between agents ${str(a_refs)}.`, 'Debate transcript and verdict.' + storedIn(out_field, 'config.output_field'), '_executor', [`# invoke _debate_crew_${vid}.kickoff() inside the agent callback`])
      warnings.push(`agent_debate '${nid}': synthesised as sequential inner Crew — implement round loop or use MS Agent Framework for native GroupChat`)
      continue
    }

    if (ntype === 'hitl_breakpoint') {
      const prompt = get<unknown>(node, 'prompt', 'Please review and provide input.')
      const timeout_s = get<unknown>(node, 'timeout_seconds', 86400)
      const out_key = get<unknown>(node, 'output_key', '')
      if (hybrid) {
        // must not pause an automated run: only record that the flow passed here
        if (typeof prompt !== 'string' && !Array.isArray(prompt)) throw new SpecError('node.prompt must be text')
        const start = typeof prompt === 'string' ? Array.from(prompt).slice(0, 80).join('') : prompt.slice(0, 80)
        lines.push(`# hitl_breakpoint: ${nid} — flagged in _flow_state (hybrid, no console pause)`, `_flow_state.setdefault('_hitl_flags', []).append({'node': ${repr(nid)}, 'prompt': ${repr(start)}})`, '')
        continue
      }
      emitTask(prompt, 'Human reviewer decision.' + storedIn(out_key, 'node.output_key'), '_executor', ['human_input=True,  # hitl_breakpoint', `# timeout_seconds=${str(timeout_s)} — enforce at orchestration layer`])
      continue
    }

    if (ntype === 'llm_call') {
      const system = crewaiTemplate(get(node, 'system_prompt', ''), 'node.system_prompt')
      const prompt = crewaiTemplate(get(node, 'prompt_template', ''), 'node.prompt_template')
      const out_key = get<unknown>(node, 'output_key', '')
      const branch = dictOrEmpty(get(node, 'fail_branch', null), 'node.fail_branch')
      const desc = [system, prompt].filter(Boolean).join('\n\n') || 'Call LLM with configured prompt.'
      const extra: string[] = []
      const target = get<unknown>(branch, 'target', null)
      if (truthy(target)) {
        const retry = dictOrEmpty(get(branch, 'retry', null), 'fail_branch.retry')
        const max_a = get<unknown>(retry, 'max_attempts', 3)
        extra.push(`# fail_branch → target=${repr(target)}, max_attempts=${str(max_a)}`)
        extra.push(`# Use Task(max_retries=${str(max_a)}) or wrap crew.kickoff() in a try/except`)
        warnings.push(`llm_call '${nid}': fail_branch.target='${str(target)}' noted above`)
      }
      emitTask(desc, 'LLM-generated text.' + storedIn(out_key, 'node.output_key'), '_executor', extra)
      continue
    }

    if (ntype === 'tool_invoke') {
      const tool_id = get<unknown>(node, 'tool_id', '')
      const tool_ref = truthy(tool_id) ? `[${varName(tool_id)}]` : '[]'
      const branch = dictOrEmpty(get(node, 'fail_branch', null), 'node.fail_branch')
      const extra: string[] = [`tools=${tool_ref},`]
      const target = get<unknown>(branch, 'target', null)
      if (truthy(target)) {
        const retry = dictOrEmpty(get(branch, 'retry', null), 'fail_branch.retry')
        const max_a = get<unknown>(retry, 'max_attempts', 3)
        extra.push(`# fail_branch → target=${repr(target)}, max_attempts=${str(max_a)}`)
        warnings.push(`tool_invoke '${nid}': fail_branch.target='${str(target)}' noted above`)
      }
      emitTask(`Invoke tool '${str(tool_id)}' with the current state inputs.`, 'Tool invocation result.', '_executor', extra)
      continue
    }

    if (ntype === 'memory_read') {
      const store_id = get<unknown>(node, 'store_id', '')
      const retrieval_mode = get<unknown>(node, 'retrieval_mode', 'key_value')
      const declared = get<unknown>(node, 'output_key', '')
      const out_key = truthy(declared) ? declared : safeId(nid)
      const queryExpr = get<unknown>(node, 'query_expr', '')
      const backend = get<unknown>(entry(stores(), store_id, 'node.store_id'), 'backend', '')

      if (hybrid) {
        // read in Python, so that _flow_state is filled before the Crew runs
        const qkey = lastSegment(queryExpr, 'node.query_expr')
        if (retrieval_mode === 'semantic' && backend === 'qdrant') {
          const inst_name = `${safeId(store_id)}_search_tool`
          lines.push(`# memory_read: ${nid} → ${str(store_id)} (qdrant, semantic) [hybrid Python]`, 'try:', `    _q_${vid} = str(_flow_state.get(${repr(qkey)}, '') or '') if ${repr(qkey)} else ''`, `    if _q_${vid}:`, `        _flow_state[${repr(out_key)}] = ${inst_name}._run(_q_${vid})`, '    else:', `        _flow_state.setdefault(${repr(out_key)}, None)`, 'except Exception as _me:', "    _flow_state.setdefault('_fn_ref_errors', []).append(", `        f'memory_read:${nid} -> {type(_me).__name__}: {_me}')`, `    _flow_state.setdefault(${repr(out_key)}, None)`, '')
        } else if (backend === 'postgres') {
          lines.push(`# memory_read: ${nid} → ${str(store_id)} (postgres, key_value) [hybrid Python]`, `_flow_state.setdefault(${repr(out_key)}, _inputs.get(${repr(out_key)}) or None)`, '')
        } else if (backend === 'redis') {
          const key_suffix = truthy(qkey) ? qkey : 'session_id'
          lines.push(`# memory_read: ${nid} → ${str(store_id)} (redis, key_value) [hybrid Python]`, 'try:', '    import redis as _redis_mod, json as _rjson', "    _redis_r = _redis_mod.from_url(os.environ.get('REDIS_URL', 'redis://localhost:6379'))", `    _rkey_${vid} = str(_flow_state.get(${repr(key_suffix)}, '') or '')`, `    _rval_${vid} = _redis_r.get(f'profile:{_rkey_${vid}}') if _rkey_${vid} else None`, `    _flow_state[${repr(out_key)}] = _rjson.loads(_rval_${vid}) if _rval_${vid} else None`, 'except Exception as _me:', "    _flow_state.setdefault('_fn_ref_errors', []).append(", `        f'memory_read:${nid} -> {type(_me).__name__}: {_me}')`, `    _flow_state.setdefault(${repr(out_key)}, None)`, '')
        } else {
          lines.push(`# memory_read: ${nid} → ${str(store_id)} (${str(backend)}, ${str(retrieval_mode)}) [hybrid stub]`, `_flow_state.setdefault(${repr(out_key)}, None)`, '')
        }
        continue
      }

      if (retrieval_mode === 'semantic' && backend === 'qdrant') {
        const tool_name = `${safeId(store_id)}_search`
        emitTask(`Use the ${tool_name} tool to find relevant information about: {question}`, `Retrieved document chunks from the '${str(store_id)}' knowledge base.`, '_executor')
      } else {
        emitTask(`Read from memory store '${str(store_id)}' using ${str(retrieval_mode)} retrieval.`, 'Retrieved content.' + storedIn(out_key, 'node.output_key'), '_executor', ['# CrewAI uses built-in agent memory — configure via Agent(memory=True)'])
      }
      continue
    }

    if (ntype === 'memory_write') {
      const store_id = get<unknown>(node, 'store_id', '')
      const key_expr = get<unknown>(node, 'key_expr', '')
      const val_expr = get<unknown>(node, 'value_expr', '')
      const tier = get<unknown>(node, 'tier', 'short')
      const backend = get<unknown>(entry(stores(), store_id, 'node.store_id'), 'backend', '')
      const write_mode = get<unknown>(node, 'write_mode', 'upsert')

      if (hybrid) {
        const kkey = lastSegment(key_expr, 'node.key_expr')
        const vkey = lastSegment(val_expr, 'node.value_expr')
        const out = python(ntype)
        if (backend === 'redis') {
          out.push(`# memory_write: ${nid} → ${str(store_id)} (redis, ${str(write_mode)}) [hybrid Python]`, 'try:', '    import redis as _redis_mod, json as _wjson', "    _redis_w = _redis_mod.from_url(os.environ.get('REDIS_URL', 'redis://localhost:6379'))", `    _wkey_${vid} = str(_flow_state.get(${repr(kkey)}, '') or '') if ${repr(kkey)} else ''`, `    _wval_${vid} = _flow_state.get(${repr(vkey)})`, `    if _wkey_${vid} and _wval_${vid} is not None:`, `        _redis_w.set(f'profile:{_wkey_${vid}}', _wjson.dumps(_wval_${vid}, default=str))`, "        _flow_state.setdefault('_memory_write_log', []).append(", `            {'store': ${repr(store_id)}, 'key': _wkey_${vid}, 'status': 'written'})`, 'except Exception as _me:', "    _flow_state.setdefault('_fn_ref_errors', []).append(", `        f'memory_write:${nid} -> {type(_me).__name__}: {_me}')`, '')
        } else {
          // Postgres and others: run_api's output handler takes the snapshot from _flow_state
          out.push(`# memory_write: ${nid} → ${str(store_id)} (${str(backend)}, ${str(write_mode)}) [hybrid Python]`, '# session_snapshot persists via cross-turn state injection', "_flow_state.setdefault('_memory_write_log', []).append(", `    {'store': ${repr(store_id)}, 'key': _flow_state.get(${repr(kkey)}), 'status': 'captured'})`, '')
        }
        continue
      }

      emitTask(`Write to memory store '${str(store_id)}': key=${str(key_expr)}, value=${str(val_expr)}.`, 'Memory write confirmed.', '_executor', [`# memory tier: '${str(tier)}' → unified memory via Crew(memory=True) (crewai 1.x, ADR-001 RFC-2)`])
      continue
    }

    if (ntype === 'transform') {
      const mode = get<unknown>(node, 'mode', 'mapping')
      const fn_ref = get<unknown>(node, 'fn_ref', '')
      const mapping = get<unknown>(node, 'mapping', [])
      const isFnRef = mode === 'fn_ref' && truthy(fn_ref)
      if (hybrid && isFnRef) {
        // Python, not an LLM task: it runs at exec() time, before the tasks resolve their placeholders
        const parts = fnRefParts(fn_ref)
        python(ntype).push(`# transform fn_ref: ${str(fn_ref)} (Python, hybrid mode)`, `_fn_ref(${repr(parts[0])}, ${repr(parts[1])})`, '')
        continue
      }
      let desc: string
      if (isFnRef) desc = `Transform state using function ref '${str(fn_ref)}'.`
      else if (truthy(mapping)) {
        if (!Array.isArray(mapping)) throw new SpecError('node.mapping must be a list')
        const pairs = mapping
          .slice(0, 4)
          .map((pair) => dict(pair, 'a mapping entry'))
          .map((m) => `${str(get(m, 'from', ''))}→${str(get(m, 'to', ''))}`)
          .join('; ')
        desc = `Map state fields: ${pairs}.`
      } else desc = 'Transform the current state.'
      emitTask(desc, 'Transformed state fields populated.', '_executor')
      continue
    }

    if (ntype === 'condition') {
      const branches = items(get(node, 'branches', []), 'node.branches')
      const def_target = get<unknown>(node, 'default_target', '')
      if (hybrid) {
        // evaluated in Python; later steps read the route from _flow_state
        const out = python(ntype)
        out.push(`# condition: ${nid} (Python evaluation, hybrid mode)`)
        for (const branch of branches) {
          const b = dict(branch, 'a branch')
          const cond = dict(get(b, 'condition', {}), 'branch.condition')
          const expr = get<unknown>(cond, 'expr', '')
          const target = get<unknown>(b, 'target', '')
          if (truthy(expr)) out.push(`if _eval_cond(${repr(pythonCondition(cond))}):`, `    _flow_state['_route_${vid}'] = ${repr(target)}`)
        }
        if (truthy(def_target)) out.push(`if '_route_${vid}' not in _flow_state:`, `    _flow_state['_route_${vid}'] = ${repr(def_target)}`)
        out.push('')
        continue
      }
      const branchList = [
        ...branches.map((b) => get<unknown>(dict(b, 'a branch'), 'target', '')),
        ...(truthy(def_target) ? [`${str(def_target)} (default)`] : []),
      ]
      const targets = branchList.filter(truthy).map((t) => text(t, 'branch.target')).join(', ')
      emitTask('Evaluate conditions and return the name of the branch to follow.', 'One of: ' + targets + '.', '_executor')
      warnings.push(`condition '${nid}': CrewAI has no native routing — inspect task_${vid}.output after kickoff to branch manually`)
      continue
    }

    if (ntype === 'parallel_join') {
      if (hybrid) {
        lines.push(`# parallel_join: ${nid} — branches already merged in _flow_state (hybrid mode)`, '')
        continue
      }
      const wait_for = get<unknown>(node, 'wait_for', 'all')
      const reducer = get<unknown>(node, 'join_reducer', 'merge')
      emitTask(`Collect and merge parallel branch results (wait_for=${str(wait_for)}, reducer=${str(reducer)}).`, 'Merged state from all parallel branches.', '_executor')
      continue
    }

    if (ntype === 'subgraph') {
      const flow_ref = get<unknown>(node, 'flow_ref', '')
      emitTask(`Execute subgraph '${str(flow_ref)}' with the current state inputs.`, 'Subgraph execution result.', '_executor', [`# Load and kickoff a nested Crew for flow_ref='${str(flow_ref)}'`])
      warnings.push(`subgraph '${nid}': flow_ref='${str(flow_ref)}' — compile and invoke as a nested Crew.kickoff() call`)
      continue
    }

    warnings.push(`Unknown node type '${ntype}' for '${nid}' — stub task emitted`)
    emitTask(`Execute ${ntype} node '${nid}'.`, 'Result.', '_executor')
  }

  return lines.join('\n')
}

const PROCESSES = new Map<unknown, string>([
  ['sequential', 'Process.sequential'],
  ['hierarchical', 'Process.hierarchical'],
  ['consensual', 'Process.sequential'], // no direct equivalent
])

const TIER_COMMENTS = new Map<unknown, string>([
  ['short', 'short-term (unified memory, crewai 1.x)'],
  ['long', 'long-term  (unified memory, crewai 1.x)'],
  ['entity', 'entity     (unified memory, crewai 1.x)'],
  ['user', 'user       (unified memory, crewai 1.x)'],
])

/** `sorted()` of the set of memory tiers written to. */
function writtenTiers(nodes: Node[]): unknown[] {
  const tiers = new Map<unknown, unknown>()
  for (const n of nodes) {
    if (n.type !== 'memory_write') continue
    const tier = get<unknown>(n, 'tier', 'short')
    const id = key(tier, 'node.tier')
    if (!tiers.has(id)) tiers.set(id, tier)
  }
  const found = [...tiers.values()]
  if (found.length < 2) return found
  if (found.every((t) => typeof t === 'string')) return (found as string[]).sort()
  if (found.every((t) => typeof t === 'number' || typeof t === 'boolean')) return found.sort((a, b) => Number(a) - Number(b))
  throw new SpecError('memory tiers must all be text')
}

function crewAndKickoff(spec: RawSpec, sortedNodes: Node[], hybrid: boolean, post: string): string {
  const agentIds = new Set<unknown>(get<Node[]>(spec, 'agents', []).map((a) => key(a.id, 'agent.id')))
  const flowConfig = dict(get(spec, 'flow_config', {}), 'spec.flow_config')
  const processType = get<unknown>(flowConfig, 'process_type', 'sequential')
  const managerRef = get<unknown>(flowConfig, 'manager_agent_ref', '')
  const checkpoint = get<unknown>(flowConfig, 'checkpoint', {})
  const telemetry = get<unknown>(flowConfig, 'telemetry', {})
  const process_val = PROCESSES.get(key(processType, 'flow_config.process_type')) ?? 'Process.sequential'

  const skipped = new Set(['input', 'output', 'annotation', 'parallel_fork'])
  const pythonTypes = new Set(['condition', 'memory_read', 'memory_write', 'parallel_join', 'hitl_breakpoint'])
  const isPython = (n: Node) => hybrid && (isFnRefTransform(n) || pythonTypes.has(n.type) || HARNESS_DESCRIPTIONS.has(n.type))

  const taskVars = sortedNodes.filter((n) => !skipped.has(n.type) && !isPython(n)).map((n) => `task_${safeId(n.id)}`)
  const agentVars = [...get<Node[]>(spec, 'agents', []).map((a) => varName(a.id)), '_executor']

  const lines: string[] = ['', '# ─── Crew ───────────────────────────────────────────────────────────────────', '', 'crew = Crew(', `    agents=[${agentVars.join(', ')}],`, `    tasks=[${taskVars.join(', ')}],`, `    process=${process_val},`]
  if (processType === 'hierarchical' && agentIds.has(key(managerRef, 'flow_config.manager_agent_ref'))) lines.push(`    manager_agent=${varName(managerRef)},`)
  if (processType === 'consensual') lines.push('    # process_type=consensual → no direct equivalent; using sequential')

  // hybrid mode: no CrewAI memory or tracing, which need OpenAI; state is in _flow_state
  if (!hybrid) {
    const saved = dict(checkpoint, 'flow_config.checkpoint')
    const checkpointed = truthy(get(saved, 'enabled', null))
    if (checkpointed) {
      const backend = get<unknown>(saved, 'backend', 'memory')
      lines.push(`    memory=True,  # checkpoint.backend=${str(backend)}`)
    }
    const tiers = writtenTiers(get<Node[]>(spec, 'nodes', []))
    if (tiers.length && !checkpointed) lines.push('    memory=True,  # memory_write nodes present — unified memory (crewai 1.x)')
    for (const tier of tiers) {
      const desc = str(TIER_COMMENTS.get(tier) ?? tier)
      lines.push(`    # memory tier '${str(tier)}': ${desc} — configure storage via CREWAI_STORAGE_DIR env`)
    }
    const traced = dict(telemetry, 'flow_config.telemetry')
    if (truthy(get(traced, 'enabled', null))) {
      const provider = get<unknown>(traced, 'provider', '')
      lines.push(`    # telemetry.provider=${repr(provider)}`)
      if (provider === 'langfuse') lines.push('    # set CREWAI_TRACING_ENABLED=true or tracing=True below for Langfuse traces')
      lines.push('    tracing=True,  # telemetry.enabled=true in spec')
    }
  } else {
    lines.push('    # memory/tracing disabled in hybrid mode (state via _flow_state; Langfuse via adapter)')
  }

  lines.push('    verbose=True,', ')', '')

  // example kickoff inputs from state_schema.required
  const stateSchema = dict(get(spec, 'state_schema', {}), 'spec.state_schema')
  const required = items(get(stateSchema, 'required', []), 'state_schema.required')
  const properties = get<unknown>(stateSchema, 'properties', {})
  // field → [its name as first written, example]; a Map keeps a repeated name in its first place
  const examples = new Map<unknown, [unknown, string]>()
  for (const f of required) {
    const id = key(f, 'state_schema.required')
    const property = entry(dict(properties, 'state_schema.properties'), f, 'state_schema.required')
    examples.set(id, [examples.get(id)?.[0] ?? f, `<${str(get<unknown>(property, 'type', 'str'))}>`])
  }
  const example = '{' + [...examples.values()].map(([f, v]) => `${repr(f)}: ${repr(v)}`).join(', ') + '}'

  if (post) lines.push('', post)
  lines.push('', '# ─── Kickoff ─────────────────────────────────────────────────────────────────', '', "if __name__ == '__main__':", '    result = crew.kickoff(', `        inputs=${examples.size ? example : '{}'},`, '    )')
  if (post) lines.push('    _post_crew(str(result))')
  lines.push('    print(result)')
  return lines.join('\n')
}

/** The _post_crew() function: the hybrid steps that tasks() held back until the Crew has answered. */
function postCrew(sortedNodes: Node[], deferred: string[]): string {
  if (!deferred.length) return ''
  const agent_vid = safeId(sortedNodes.find((n) => n.type === 'agent_role').id)
  const lines: string[] = [
    '# ─── Post-crew steps ──────────────────────────────────────────────────────',
    '# Called by _run_crewai after crew.kickoff() to execute post-agent Python logic.',
    '',
    'def _post_crew(crew_response: str) -> None:',
    '    """Promote crew output to response_draft and run the steps that follow the agent."""',
    '    global _flow_state',
    "    # Prefer the agent_role task's raw output over the crew's last-task output",
    '    try:',
    `        _at = task_${agent_vid}`,
    "        if hasattr(_at, 'output') and _at.output:",
    "            _raw = getattr(_at.output, 'raw', None) or str(_at.output)",
    '            if _raw:',
    '                crew_response = _raw',
    '    except (NameError, AttributeError):',
    '        pass',
    "    if not _flow_state.get('response_draft'):",
    "        _flow_state['response_draft'] = crew_response",
  ]
  lines.push(...deferred.map((line) => (line ? `    ${line}` : line)))
  lines.push('')
  return lines.join('\n')
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function compileCrewAI(input: RawSpec): CompileResult {
  checkShape(input)
  const spec = prepareForCodegen(input)
  const warnings: string[] = []
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<any[]>(spec, 'edges', [])
  if (!truthy(nodes)) return { code: "# Empty spec — no nodes to compile.\n", warnings: [] }

  const sortedNodes = topoSort(nodes, edges)
  const harnessEnabled = harnessMetaEnabled(spec)
  // Hybrid mode (fn_ref transforms run as Python beside the CrewAI tasks) only for harness flows that have them.
  const hybrid = harnessEnabled && hasFnRefs(spec)

  // built in the Python's order, so that bad input fails at the same place
  const head = header(spec)
  const toolSection = tools(spec)
  const agentSection = agents(spec)
  const deferred: string[] = []
  const taskSection = tasks(spec, sortedNodes, warnings, hybrid, deferred)
  const crewSection = crewAndKickoff(spec, sortedNodes, hybrid, postCrew(sortedNodes, deferred))
  const stateHeader = hybrid ? STATE_HEADER : ''

  const code = [head, harnessEnabled ? HARNESS_PREAMBLE : '', stateHeader, toolSection, agentSection, taskSection, crewSection]
    .filter(Boolean)
    .join('\n\n')
  return { code, warnings }
}
