// Compiles a FlowSpec to Microsoft Agent Framework (semantic-kernel) Python.
// The golden files in packages/compiler/fixtures/golden/microsoft_agent_framework/ hold its output for every test flow.
//
// Like mastra.ts, the input is the spec as written, not as a schema would normalise it. Where the Python compiler would
// raise on a value of the wrong kind, this one raises SpecError.
//
// Intended differences from Python:
// * every pause takes its own answer, and a fail_branch and every step of a parallel branch are run;
// * extra tool implementations are an argument; Python loads them from plugin modules.
import { pythonMapStep, pythonNodeStep } from './registered-nodes.js'
import { checkShape, SpecError } from './check-shape.js'
import { prepareForCodegen } from './codegen-guard.js'
import { parseExpression, toPython } from './expression.js'
import * as harness from './harness-nodes.js'
import * as wiring from './harness-wiring.js'
import * as svc from './harness-service.js'
import { conditionalEdgesAsNodes, uniqueNames, warnUnwiredRoutes } from './mastra.js'
import { get, replaceAll, truthy } from './python.js'
import type { CompileResult, RawSpec } from './types.js'

type Node = any
type Dict = Record<string, any>

export const ADAPTER_VERSION = '0.1.0'
export const SK_MIN = '>=1.0.0'

/** A tool implementation: the import line it needs, if any, and the lines of its async method body. */
export type MafToolImpl = readonly [importLine: string | null, body: readonly string[]]

// ─── Python behaviour ────────────────────────────────────────────────────────
// Local because python.ts does not cover them: repr() of characters Python does not print as they are, float
// formatting, str.splitlines / strip, and the errors Python raises for values of the wrong kind.

const hasOwn = (object: object, key: unknown): key is string => typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key)
const isDict = (v: unknown): v is Dict => v !== null && typeof v === 'object' && !Array.isArray(v)

function fail(what: string): never {
  throw new SpecError(what)
}

/** A value `.get` is called on. */
const dict = (value: unknown, what: string): Dict => (isDict(value) ? value : fail(`${what} must be an object`))
/** `value or {}` */
const dictOr = (value: unknown, what: string): Dict => (truthy(value) ? dict(value, what) : {})
/** A value string methods are called on. */
const text = (value: unknown, what: string): string => (typeof value === 'string' ? value : fail(`${what} must be a string`))
/** A value used as a dictionary key. */
const hashable = <T>(value: T, what: string): T => (value === null || typeof value !== 'object' ? value : fail(`${what} must be a single value`))

/** What `for x in value` visits. */
function iterate(value: unknown, what: string): any[] {
  if (typeof value === 'string') return Array.from(value)
  if (Array.isArray(value)) return value
  return isDict(value) ? Object.keys(value) : fail(`${what} must be a list`)
}
/** `part in value` */
const contains = (value: unknown, part: string): boolean => (typeof value === 'string' ? value.includes(part) : iterate(value, 'a value').includes(part))
/** `value or []` */
const listOr = (value: unknown, what: string): any[] => (truthy(value) ? iterate(value, what) : [])

function floatRepr(value: number): string {
  if (Number.isNaN(value)) return 'nan'
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : '-inf'
  const size = Math.abs(value)
  if (size !== 0 && (size < 1e-4 || size >= 1e16)) return value.toExponential().replace(/e([+-])(\d)$/, 'e$10$2')
  return Number.isInteger(value) ? `${value}.0` : String(value)
}

/** A JSON number as Python prints it. A whole number is taken for an int: JSON 1.0 and 1 are the same number here. */
function numberRepr(value: number): string {
  if (!Number.isInteger(value)) return floatRepr(value)
  return Math.abs(value) < 1e21 ? String(value) : BigInt(value).toString()
}

const UNPRINTABLE = /[\p{C}\p{Z}]/u

function stringRepr(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'"
  let out = ''
  for (const c of value) {
    const code = c.codePointAt(0) as number
    if (c === '\\' || c === quote) out += `\\${c}`
    else if (c === '\n') out += '\\n'
    else if (c === '\r') out += '\\r'
    else if (c === '\t') out += '\\t'
    else if (c === ' ' || !UNPRINTABLE.test(c)) out += c
    else if (code < 0x100) out += `\\x${code.toString(16).padStart(2, '0')}`
    else if (code < 0x10000) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += `\\U${code.toString(16).padStart(8, '0')}`
  }
  return `${quote}${out}${quote}`
}

function repr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'number') return numberRepr(value)
  if (typeof value === 'string') return stringRepr(value)
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`
  const pairs: [unknown, unknown][] = value instanceof Map ? [...value] : Object.entries(value as Dict)
  return `{${pairs.map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(', ')}}`
}

const str = (value: unknown): string => (typeof value === 'string' ? value : repr(value))

// Python's whitespace and line breaks, which are not JavaScript's.
const SPACE = '[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]'
const IS_SPACE = new RegExp(`^${SPACE}$`)
const LEADING_SPACE = new RegExp(`^${SPACE}+`)
const LINE_BREAK = /\r\n|[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029]/

function rstrip(value: string): string {
  let end = value.length
  while (end > 0 && IS_SPACE.test(value[end - 1] as string)) end -= 1
  return value.slice(0, end)
}
const strip = (value: string) => rstrip(value).replace(LEADING_SPACE, '')

function splitLines(value: string): string[] {
  const lines = value.split(LINE_BREAK)
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Indents every line that is not blank; blank lines become empty. */
const indentLines = (lines: string[]) => lines.map((line) => (strip(line) ? `    ${line}` : '')).join('\n')

// ─── Utilities ───────────────────────────────────────────────────────────────

/** Any node or agent id as a Python identifier. */
export function safeId(id: unknown): string {
  const chars = iterate(id, 'an id').map((c) => {
    const part = text(c, 'an id')
    return part === '_' || /^[\p{L}\p{N}]+$/u.test(part) ? part : '_'
  })
  return chars.join('').replace(/^[0-9]+/, '') || '_node'
}

const nodeNames = (spec: RawSpec) => uniqueNames(get<Node[]>(spec, 'nodes', []).map((n) => n.id), safeId)

/** Tools are methods of one class, named by their id: not a keyword, and not one of Python's own __names__. */
const toolNames = (spec: RawSpec) =>
  uniqueNames(Object.keys(dictOr(spec['tools'], 'tools')), (id) => {
    const name = safeId(id)
    if (PY_KEYWORDS.has(name)) return `${name}_`
    return name.startsWith('__') ? `tool${name}` : name
  })

/** A triple-quoted Python string literal. */
function pyStr(value: unknown): string {
  let body = text(value, 'a text setting')
  // a text over several lines goes on one line, escaped: node bodies are indented line by line, which would change it
  if (LINE_BREAK.test(body)) return repr(body)
  let tail = ''
  // it would merge with the closing quotes and end the literal early
  if (body.endsWith('"')) [body, tail] = [body.slice(0, -1), '\\"']
  return `"""${replaceAll(replaceAll(body, '\\', '\\\\'), '"""', '\\"\\"\\"')}${tail}"""`
}

/** module:function, or the whole reference with a default function name. */
function refParts(ref: unknown, fallback: string): [unknown, unknown] {
  if (typeof ref === 'string') {
    const at = ref.lastIndexOf(':')
    return at === -1 ? [ref, fallback] : [ref.slice(0, at), ref.slice(at + 1)]
  }
  // a list of references passes the guard, and Python writes the list itself
  if (contains(ref, ':')) fail('a function reference must be a string')
  return [ref, fallback]
}

// ─── Graph analysis ──────────────────────────────────────────────────────────

const edgeFrom = (e: Dict): unknown => get(e, 'from', get(e, 'source', ''))
const edgeTo = (e: Dict): unknown => get(e, 'to', get(e, 'target', ''))
const known = (ids: Map<unknown, unknown>, id: unknown) => ids.has(hashable(id, 'an edge end'))

function buildAdjacency(nodes: Node[], edges: Dict[]) {
  const byId = new Map<unknown, Node>(nodes.map((n) => [n.id, n]))
  const fwd = new Map<unknown, string[]>()
  const bwd = new Map<unknown, string[]>()
  const push = (map: Map<unknown, string[]>, key: string, value: string) => {
    const list = map.get(key)
    if (list) list.push(value)
    else map.set(key, [value])
  }
  for (const e of edges) {
    const from = edgeFrom(e) as string
    const to = edgeTo(e) as string
    if (known(byId, from) && known(byId, to)) {
      push(fwd, from, to)
      push(bwd, to, from)
    }
  }
  return { byId, fwd, bwd }
}

/** Kahn's topological sort; nodes in a cycle follow in the order they are written. */
function topoSort(nodes: Node[], edges: Dict[]): Node[] {
  const { byId, fwd } = buildAdjacency(nodes, edges)
  const inDegree = new Map<unknown, number>(nodes.map((n) => [n.id, 0]))
  for (const targets of fwd.values()) for (const t of targets) inDegree.set(t, (inDegree.get(t) as number) + 1)
  const order = [...inDegree].filter(([, d]) => d === 0).map(([id]) => id)
  for (let i = 0; i < order.length; i++) {
    for (const t of fwd.get(order[i]) ?? []) {
      inDegree.set(t, (inDegree.get(t) as number) - 1)
      if (inDegree.get(t) === 0) order.push(t)
    }
  }
  const seen = new Set(order)
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id)
  return order.map((id) => byId.get(id))
}

/** target node → the nodes whose output it takes as context. */
function buildContextMap(edges: Dict[]): Map<unknown, unknown[]> {
  const context = new Map<unknown, unknown[]>()
  for (const e of edges) {
    const from = get<unknown>(e, 'context_from', [])
    const to = edgeTo(e)
    if (!truthy(from) || !truthy(to)) continue
    const sources = context.get(hashable(to, 'an edge end')) ?? []
    for (const source of iterate(from, 'context_from')) sources.push(source)
    context.set(to, sources)
  }
  return context
}

// ─── Harness code ────────────────────────────────────────────────────────────

const SERVICE_PREAMBLE = `# ─── Harness state (node service) ────────────────────────────────────────────
${svc.SERVICE_IMPORT}
import json, re


# One run in the node service for each run of the flow. A resume runs the flow again from the start; keep HARNESS_RUN_ID
# the same to find the run again.
def _new_harness_state() -> None:
    _harness_new_run()


def _harness_run_of_flow() -> str:
    return _harness_run_id(None, create=False)

`

const harnessPreamble = (): string => svc.serviceMode() ? SERVICE_PREAMBLE : `# ─── Harness state ───────────────────────────────────────────────────────────
import sys as _sys, pathlib as _pl, os as _os
# __file__ is undefined when the code is exec()'d — fall back to cwd (/app in container)
_sys.path.insert(0, str(_pl.Path(globals().get('__file__') or _os.getcwd()).resolve().parent
                        if globals().get('__file__') else _os.getcwd()))
from harness.runtime import build_harness_run_state as _build_harness_run_state

import uuid as _uuid_run

# One HarnessRunState per run. A resume runs the flow again from the start, so it builds its state again too.
_HARNESS: ContextVar[Any] = ContextVar('_harness_state', default=None)


def _new_harness_state() -> None:
    # seeded the way the TS initializeHarness seeds a run
    _HARNESS.set(_build_harness_run_state(_os.environ.get("HARNESS_RUN_ID") or _uuid_run.uuid4().hex))


def harness_state() -> Any:
    """The HarnessRunState of the run in progress."""
    run = _HARNESS.get()
    if run is None:
        raise RuntimeError('no flow is running: each run has a harness state of its own')
    return run


try:
    from harness.process_tools import list_processes as _list_processes
    from harness.process_tools import load_process as _load_process
    from harness.process_tools import get_current_step as _get_current_step
    from harness.process_tools import complete_step as _complete_step
    from harness.process_registry import DEFAULT_REGISTRY as _concept_registry
    def list_processes(): return _list_processes(_concept_registry)
    def load_process(concept_id): return _load_process(concept_id, harness_state().task_graph, _concept_registry)
    def get_current_step(): return _get_current_step(harness_state().task_graph)
    def complete_step(step_id): return _complete_step(step_id, harness_state().task_graph)
except ImportError:
    pass

# ─── LangChain shims for harness node compilers ───────────────────────────
# Harness node compilers emit code using _make_llm / _invoke_with_trace /
# HumanMessage — originally written for the LangGraph adapter. These shims
# make those calls work inside the MAF-generated exec() namespace.
import json, re
from langchain_openai import ChatOpenAI as _ChatOpenAI
from langchain_core.messages import HumanMessage, SystemMessage

def _make_llm(model: str, temperature: float = 0.7, max_tokens: int = 1024):
    _base_url = _os.environ.get("OPENAI_BASE_URL", "")
    _api_key  = _os.environ.get("OPENAI_API_KEY", "")
    kw: dict = {"model": model, "temperature": temperature, "max_tokens": max_tokens}
    if _base_url:
        kw["base_url"] = _base_url
        kw["api_key"]  = _api_key or "ollama"
    return _ChatOpenAI(**kw)

def _invoke_with_trace(node_id: str, model: str, llm, messages: list):
    if not _os.environ.get("LANGFUSE_PUBLIC_KEY"):
        return llm.invoke(messages)
    try:
        from langfuse import get_client as _lf_get
        _lf = _lf_get()
        _inp = [
            {"role": "system" if getattr(m, "type", "") == "system" else "user",
             "content": m.content}
            for m in messages
        ]
        with _lf.start_as_current_observation(
            name=f"llm-{node_id}", as_type="generation", model=model, input=_inp,
        ):
            _resp = llm.invoke(messages)
            _tok = getattr(_resp, "usage_metadata", {}) or {}
            _lf.update_current_generation(
                output=getattr(_resp, "content", None),
                usage_details={"input": _tok.get("input_tokens", 0), "output": _tok.get("output_tokens", 0)},
            )
            return _resp
    except Exception:
        return llm.invoke(messages)

`

/** The harness node types, with the variables each one's code works on. */
const HARNESS: Record<string, (node: Dict, model: any) => string> = {
  gather_evidence: (node) => harness.gatherEvidence(node, 'evidence_store'),
  apply_tool_reliability: (node) => harness.applyToolReliability(node, 'evidence_store', 'diagnostics'),
  update_world_model: (node, model) => harness.updateWorldModel(node, 'world_model', 'evidence_store', model),
  world_model: (node) => harness.worldModelNode(node, 'world_model'),
  hypothesis_set: (node) => harness.hypothesisSet(node, 'world_model', 'evidence_store', 'hypothesis_set'),
  control_state: (node) => harness.controlState(node, 'diagnostics', 'world_model'),
  task_graph_node: (node) => harness.taskGraph(node, 'task_graph'),
  verification_gate: wiring.verificationGate,
  recovery_node: (node) => harness.recovery(node, 'strategy_state'),
  evidence_store_node: (node) => harness.evidenceStore(node, 'evidence_store', 'tool_manifest'),
  experience_store_node: (node) => harness.experienceStore(node, '_harness_state.experience_store', 'strategy_state'),
  reviewer_pass: wiring.reviewerPass,
  process_concept: (node) => harness.processConcept(node, '_harness_state'),
}
// these write fixed code and never read the node's settings
const HARNESS_WITHOUT_SETTINGS = new Set(['control_state', 'task_graph_node', 'evidence_store_node', 'experience_store_node', 'reviewer_pass'])

function checkHarnessSettings(node: Dict): void {
  if (HARNESS_WITHOUT_SETTINGS.has(node['type'])) return
  const config = dictOr(node['harness_config'], 'harness_config')
  if (node['type'] !== 'verification_gate') return
  for (const layer of listOr(config['enabled_layers'], 'enabled_layers')) hashable(layer, 'an enabled layer')
}

function harnessStep(node: Dict, spec: RawSpec, model: unknown): string {
  checkHarnessSettings(node)
  const core = (HARNESS[node['type']] as (n: Dict, model: unknown) => string)(node, model)
  const inputKey = get<unknown>(dictOr(spec['harness_meta'], 'harness_meta'), 'input_key', 'input')
  if (svc.serviceMode()) {
    return `${indentLines(splitLines(svc.serviceBody(node, { run: '_harness_run_of_flow()', inputKey, appends: false, model, checkpointed: false })))}\n`
  }
  const body = `_harness_state = harness_state()\n${wiring.harnessBody(node, { core, inputKey, appends: false, repr })}`
  return `${indentLines(splitLines(body))}\n`
}

// ─── Code sections ───────────────────────────────────────────────────────────

function header(spec: RawSpec): string {
  const name = get<unknown>(spec, 'name', get(spec, 'id', 'unknown'))
  const fid = get<unknown>(spec, 'id', 'unknown')
  const nc = get<unknown[]>(spec, 'nodes', []).length
  const ec = get<unknown[]>(spec, 'edges', []).length
  return `"""
MS Agent Framework code generated by buildaharness-adapter v${ADAPTER_VERSION}
Flow   : ${str(name)}  (${str(fid)})
Nodes  : ${str(nc)}  |  Edges: ${str(ec)}

Install:
  pip install semantic-kernel${SK_MIN}

Run:
  python -m <this_module>
"""
`
}

const agentsById = (spec: RawSpec) =>
  new Map<unknown, Dict>(
    (truthy(spec['agents']) ? (spec['agents'] as Dict[]) : []).map((a) => [hashable(hasOwn(a, 'id') ? a['id'] : fail('every agent needs an id'), 'an agent id'), a]),
  )

/** The agent a ref names, or {}. */
const agentFor = (agents: Map<unknown, Dict>, ref: unknown): Dict => agents.get(hashable(ref, 'an agent reference')) ?? {}

/** The agent's tools that are in the tools registry. */
const registeredTools = (agent: Dict, tools: Dict): string[] =>
  listOr(agent['tools'], "an agent's tools").filter((t) => hasOwn(tools, hashable(t, 'a tool reference')))

function anyAgentUsesTools(spec: RawSpec, tools: Dict): boolean {
  const agents = agentsById(spec)
  return get<Node[]>(spec, 'nodes', []).some((node) => {
    if (node.type !== 'agent_role') return false
    const ref = get<unknown>(dictOr(node.config, 'config'), 'agent_ref', '')
    return registeredTools(agentFor(agents, ref), tools).length > 0
  })
}

const telemetryOf = (spec: RawSpec): Dict => dictOr(dictOr(spec['flow_config'], 'flow_config')['telemetry'], 'telemetry')

const hasQdrantStore = (spec: RawSpec): boolean => Object.values(dictOr(spec.memory_stores, 'memory_stores')).some((s) => dict(s, 'a memory store')['backend'] === 'qdrant')

const SK_NODE_TYPES = ['llm_call', 'agent_role', 'agent_debate', 'map_nodes']
const nodeTypes = (spec: RawSpec) => new Set(get<Node[]>(spec, 'nodes', []).map((n) => n.type as string))

function imports(spec: RawSpec): string {
  const types = nodeTypes(spec)
  const tools = dictOr(spec['tools'], 'tools')
  const needsSkBase = SK_NODE_TYPES.some((t) => types.has(t))
  const needsSkTools = anyAgentUsesTools(spec, tools)

  const lines: string[] = ['from __future__ import annotations', hasOutputMap(spec) ? 'import asyncio, json, os, re, time' : 'import asyncio, os, re, time', 'from contextvars import ContextVar', 'from typing import Any, Callable, Coroutine, Optional']
  if (needsSkBase) lines.push('from semantic_kernel import Kernel', 'from semantic_kernel.connectors.ai.open_ai import OpenAIChatCompletion', 'from semantic_kernel.contents import ChatMessageContent, ChatHistory, AuthorRole')
  if (needsSkTools) lines.push('from semantic_kernel.functions import kernel_function, KernelPlugin')
  if (types.has('agent_role') || types.has('agent_debate')) lines.push('from semantic_kernel.agents import ChatCompletionAgent, AgentGroupChat')
  if (types.has('agent_debate')) lines.push('from semantic_kernel.agents.strategies import (', '    KernelFunctionTerminationStrategy,', '    KernelFunctionSelectionStrategy,', ')', 'from semantic_kernel.functions import KernelFunctionFromPrompt')
  if (types.has('hitl_breakpoint')) lines.push('')
  if (truthy(telemetryOf(spec)['enabled'])) lines.push('# OTel — SK built-in middleware routes spans to OTLP endpoint', 'from opentelemetry import trace as _otel_trace', 'from opentelemetry.sdk.trace import TracerProvider as _TracerProvider', 'from opentelemetry.sdk.trace.export import BatchSpanProcessor as _BSP', 'from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter as _OTLPExp')
  if (hasQdrantStore(spec)) lines.push('from qdrant_client import QdrantClient', 'from langchain_openai import OpenAIEmbeddings')
  lines.push('')
  return lines.join('\n')
}

function otelSetup(spec: RawSpec): string {
  const telemetry = telemetryOf(spec)
  if (!truthy(telemetry['enabled'])) return ''
  const static_endpoint = get<unknown>(telemetry, 'otlp_endpoint', '')
  const project = get<unknown>(telemetry, 'project', 'buildaharness')
  const endpoint_expr = truthy(static_endpoint) ? repr(static_endpoint) : "os.environ.get('OTEL_EXPORTER_OTLP_ENDPOINT') or (os.environ.get('LANGFUSE_HOST', 'http://localhost:3001').rstrip('/') + '/api/public/otel/v1/traces')"
  return `# ─── OTel setup (SK built-in, routes to Langfuse OTLP) ──────────────────────

def _setup_telemetry() -> None:
    import base64 as _b64
    provider = _TracerProvider()
    _endpoint = ${endpoint_expr}
    _headers: dict = {}
    _lf_pk = os.environ.get("LANGFUSE_PUBLIC_KEY", "")
    _lf_sk = os.environ.get("LANGFUSE_SECRET_KEY", "")
    if _lf_pk and _lf_sk:
        _auth = _b64.b64encode(f"{_lf_pk}:{_lf_sk}".encode()).decode()
        _headers["Authorization"] = f"Basic {_auth}"
    exporter = _OTLPExp(endpoint=_endpoint, headers=_headers)
    provider.add_span_processor(_BSP(exporter))
    _otel_trace.set_tracer_provider(provider)
    # semantic-kernel ≥1.0 picks up the ambient TracerProvider automatically
    # via UseOpenTelemetry() on IChatClient equivalents.
    # project: ${str(project)}

_setup_telemetry()

`
}

const qdrantHelper = (): string => `def _qdrant_search(
    query: str,
    collection: str,
    embedding_model: str,
    top_k: int = 5,
    min_score: float = 0.0,
) -> list[dict]:
    """Embed *query* and run a cosine similarity search against Qdrant."""
    _base = os.environ.get("EMBED_BASE_URL") or os.environ.get("OPENAI_BASE_URL", "")
    _key  = os.environ.get("OPENAI_API_KEY", "ollama")
    _emb  = OpenAIEmbeddings(model=embedding_model, base_url=_base or None, api_key=_key)
    _vec  = _emb.embed_query(query)
    _client = QdrantClient(url=os.environ.get("QDRANT_URL", "http://localhost:6333"))
    try:
        _result = _client.query_points(
            collection_name=collection,
            query=_vec,
            limit=top_k,
            score_threshold=min_score,
            with_payload=True,
        )
    except Exception as _e:
        if getattr(_e, "status_code", None) == 404 or "doesn't exist" in str(_e):
            return []
        raise
    return [
        {"text": h.payload.get("text", ""), "source": h.payload.get("source", ""), "score": h.score}
        for h in _result.points
    ]

`

const helpers = (spec: RawSpec): string => `# ─── Runtime helpers (ADR-001) ────────────────────────────────────────────────

def _resolve(state: dict, expr: str) -> Any:
    """Resolve a $.state.key JSONPath expression against current state."""
    path = re.sub(r'^\\$\\.state\\.', '', expr.strip())
    path = re.sub(r'^\\$\\.', '', path)
    val: Any = state
    for segment in path.split('.'):
        if isinstance(val, dict):
            val = val.get(segment)
        else:
            return None
    return val


def _render(template: str, state: dict) -> str:
    """Render {{$.state.key}} mustache expressions against current state."""
    def _sub(m: re.Match) -> str:
        val = _resolve(state, m.group(1).strip())
        return str(val) if val is not None else ''
    return re.sub(r'\\{\\{([^}]+)\\}\\}', _sub, template)


# Shared in-memory stores (replace with real backends in production)
_STORES: dict[str, dict] = {}

def _store_get(store_id: str, key: Any) -> Any:
    return _STORES.get(store_id, {}).get(str(key))

def _store_set(store_id: str, key: Any, value: Any, overwrite: bool = True) -> None:
    if store_id not in _STORES:
        _STORES[store_id] = {}
    if overwrite or str(key) not in _STORES[store_id]:
        _STORES[store_id][str(key)] = value


# ─── HITL pause signal ────────────────────────────────────────────────────────

class _HitlPause(Exception):
    """Raised by hitl_breakpoint nodes to signal the runner to pause the job."""
    def __init__(self, node_id: str, prompt: str, fields: list[str]) -> None:
        super().__init__(f"HITL pause at '{node_id}'")
        self.node_id = node_id
        self.prompt  = prompt
        self.fields  = fields


# The answers a person gave, per pause node in the order it asked, and how often each node has asked in this run.
_HITL: ContextVar[Optional[dict]] = ContextVar('_hitl', default=None)

def _ask_human(node_id: str, prompt: str, fields: list[str]) -> Any:
    """The person's answer to this visit of a pause; raises _HitlPause while there is none."""
    run = _HITL.get() or {'answers': {}, 'asked': {}}
    visit = run['asked'].get(node_id, 0)
    run['asked'][node_id] = visit + 1
    given = run['answers'].get(node_id, [])
    if visit < len(given):
        return given[visit]
    raise _HitlPause(node_id=node_id, prompt=prompt, fields=fields)


# ─── Node execution wrapper (timing + callbacks) ──────────────────────────────

async def _exec_node(
    node_id: str,
    node_fn: Any,
    state:   dict,
    on_node_start: Optional[Callable] = None,
    on_node_done:  Optional[Callable] = None,
    failed:        Optional[set]      = None,
    on_node_error: Optional[Callable] = None,
) -> dict:
    """Call a node function, emit timing callbacks, and merge the result.

    For a node with a fail_branch the runner passes \`failed\`: when its last attempt failed, the node is added to it
    instead of the error being raised.
    """
    if on_node_start:
        await on_node_start(node_id)
    t0 = time.monotonic()
    try:
        result = await node_fn(state)
    except Exception as exc:
        if failed is None or getattr(exc, 'fail_target', None) is None:
            raise
        failed.add(node_id)
        if on_node_error:
            await on_node_error(node_id, str(exc))
        return {}
    elapsed_ms = int((time.monotonic() - t0) * 1000)
    if on_node_done:
        await on_node_done(node_id, elapsed_ms, None)
    return result if isinstance(result, dict) else {}

` + (hasQdrantStore(spec) ? qdrantHelper() : '')

function kernelFactory(spec: RawSpec): string {
  const types = nodeTypes(spec)
  if (!SK_NODE_TYPES.some((t) => types.has(t))) return ''
  const model_default = get<unknown>(dictOr(spec['model_defaults'], 'model_defaults'), 'model', 'gpt-4o-mini')
  return `# ─── Kernel factory ───────────────────────────────────────────────────────────

def _make_kernel(model: str = ${repr(model_default)}) -> Kernel:
    """Create a configured Kernel instance; routes to Ollama when OPENAI_BASE_URL is set."""
    kernel   = Kernel()
    _base_url = os.environ.get("OPENAI_BASE_URL", "")
    _api_key  = os.environ.get("OPENAI_API_KEY", "")
    if _base_url:
        from openai import AsyncOpenAI as _AsyncOpenAI
        _sk_timeout = float(os.environ.get("MAF_SK_TIMEOUT", "300"))
        _client = _AsyncOpenAI(base_url=_base_url, api_key=_api_key or "ollama", timeout=_sk_timeout)
        kernel.add_service(OpenAIChatCompletion(ai_model_id=model, async_client=_client))
    else:
        kernel.add_service(
            OpenAIChatCompletion(
                ai_model_id=model,
                api_key=_api_key,
                # Swap for AzureChatCompletion + endpoint env vars for Azure OpenAI.
            )
        )
    return kernel

`
}

const debateHelper = `# ─── Debate termination ─────────────────────────────────────────────────────

class _LatestMessageTermination(KernelFunctionTerminationStrategy):
    """Asks the function about the latest message.

    The stock strategy passes the whole history as a list, which a prompt template refuses to render.
    """

    async def should_agent_terminate(self, agent: Any, history: list) -> bool:
        if not history:
            return False
        result = await self.function.invoke(kernel=self.kernel, message=str(history[-1].content))
        return result is not None and self.result_parser(result)

`

function memoryStores(spec: RawSpec): string {
  const stores = dictOr(spec.memory_stores, 'memory_stores')
  if (!truthy(stores)) return ''
  const lines: string[] = ['# ─── Memory stores ───────────────────────────────────────────────────────────', '# _STORES dict is initialised in helpers above.', '# Replace _store_get/_store_set with SemanticTextMemory, VolatileMemoryStore,', '# or any IMemoryStore implementation from semantic-kernel.', '']
  for (const [sid, value] of Object.entries(stores)) {
    const sdef = dict(value, 'a memory store')
    const stype = get<unknown>(sdef, 'type', 'key_value')
    const backend = get<unknown>(sdef, 'backend', 'memory')
    const conn = get<unknown>(sdef, 'connection_env', '')
    const desc = get<unknown>(sdef, 'description', '')
    lines.push(`# store '${str(sid)}': type=${str(stype)}, backend=${str(backend)}` + (truthy(conn) ? `, conn_env=${str(conn)}` : '') + (truthy(desc) ? `  # ${str(desc)}` : ''))
  }
  lines.push('')
  return lines.join('\n')
}

const BUILTIN_TOOLS: Record<string, MafToolImpl> = {
  web_search: ['from langchain_community.tools import DuckDuckGoSearchRun as _DDGSearch', ['_ddg = _DDGSearch()', 'return _ddg.invoke(query)']],
}

const PY_KEYWORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '))
const PY_TYPES: Record<string, string> = { string: 'str', integer: 'int', number: 'float', boolean: 'bool', array: 'list', object: 'dict' }

interface ToolParam { name: string; py: string; type: string; required: boolean }

/**
 * The parameters a tool takes: its input_schema's properties, then anything else a tool_invoke node passes it.
 * Null for the default single `query`.
 */
function toolParams(spec: RawSpec, tid: unknown, tool: unknown): ToolParam[] | null {
  const schema = isDict(tool) && isDict(tool['input_schema']) ? tool['input_schema'] : {}
  const properties = isDict(schema['properties']) ? schema['properties'] : {}
  const required = new Set<unknown>(Array.isArray(schema['required']) ? schema['required'] : [])
  const found = new Map<string, { type: string; required: boolean }>()
  for (const [name, p] of Object.entries(properties)) {
    const type = isDict(p) && hasOwn(PY_TYPES, p['type']) ? (PY_TYPES[p['type'] as string] as string) : 'Any'
    found.set(name, { type, required: required.has(name) })
  }
  for (const node of get<Node[]>(spec, 'nodes', [])) {
    if (node.type !== 'tool_invoke' || node.tool_id !== tid || !isDict(node.input_map)) continue
    for (const name of Object.keys(node.input_map)) if (!found.has(name)) found.set(name, { type: 'Any', required: false })
  }
  const query = found.get('query')
  if (!found.size || (found.size === 1 && query && (query.type === 'str' || query.type === 'Any'))) return null
  const taken = new Set(['self'])
  return [...found].map(([name, p]) => {
    let py = name.replace(/\W/g, '_').replace(/^(?=\d|$)/, '_')
    if (PY_KEYWORDS.has(py)) py += '_'
    const wanted = py
    for (let n = 2; taken.has(py); n++) py = `${wanted}_${n}`
    taken.add(py)
    return { name, py, ...p }
  })
}

const signature = (params: ToolParam[]) =>
  `self, *, ${params.map((p) => (p.required ? `${p.py}: ${p.type}` : `${p.py}: Optional[${p.type}] = None`)).join(', ')}`

/** The tool_invoke nodes that name state keys for the tool's output. */
const hasOutputMap = (spec: RawSpec) => get<Node[]>(spec, 'nodes', []).some((n) => n.type === 'tool_invoke' && isDict(n.output_map) && truthy(n.output_map))

const toolFieldHelper = `def _tool_field(result: Any, field: str) -> Any:
    """A field of a tool's output (an object, or one written as JSON); 'result' also names the whole output."""
    value = result
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            pass
    if isinstance(value, dict) and field in value:
        return value[field]
    return result if field == 'result' else None

`

function toolStubs(spec: RawSpec, extra: Record<string, MafToolImpl>): string {
  const tools = dictOr(spec['tools'], 'tools')
  if (!truthy(tools)) return ''
  const agentsUseTools = anyAgentUsesTools(spec, tools)

  const importLines: string[] = []
  const lines: string[] = ['# ─── Tools (KernelFunctions) ─────────────────────────────────────────────────', '# MCP-source tools: replace the stub body with an async HTTP call to', '# mcp_server_url (set via env var per ADR-001 Q12).', '', 'class _ToolStubs:']
  const toolName = toolNames(spec)
  for (const [tid, value] of Object.entries(tools)) {
    const tdef = dict(value, 'a tool')
    const vid = toolName(tid)
    const desc = get<unknown>(tdef, 'description', tid)
    const source = get<unknown>(tdef, 'source', 'npm')
    const ref = get<unknown>(tdef, 'tool_ref', tid)
    const mcp_url = get<unknown>(tdef, 'mcp_server_url', '')

    lines.push(`    # tool_ref: ${str(ref)}  source: ${str(source)}`)

    const builtin = hasOwn(extra, tid) ? extra[tid] : hasOwn(BUILTIN_TOOLS, tid) ? BUILTIN_TOOLS[tid] : undefined
    let methodLines: string[]
    const mcp = source === 'mcp' && truthy(mcp_url)
    // a built-in or plugin body is written against `query`
    const params = builtin && !mcp ? null : toolParams(spec, tid, tdef)
    if (mcp) {
      const args = params ? signature(params) : 'self, query: str'
      const sent = params ? `{${params.map((a) => `${repr(a.name)}: ${a.py}`).join(', ')}}` : "{'query': query}"
      const env_var = replaceAll(replaceAll(text(mcp_url, 'mcp_server_url'), '${', ''), '}', '')
      methodLines = [`    async def ${vid}(${args}) -> str:`, `        # MCP tool — calls server at env var ${repr(env_var)}`, '        import httpx', `        url = os.environ.get(${repr(env_var)}, '')`, '        if not url:', `            raise RuntimeError(f"MCP server URL env var ${repr(env_var)} is not set")`, '        async with httpx.AsyncClient() as client:', `            r = await client.post(url, json=${sent})`, '            return r.text', '']
    } else if (builtin) {
      const [importLine, body] = builtin
      if (importLine) importLines.push(importLine)
      methodLines = [`    async def ${vid}(self, query: str) -> str:`, ...body.map((stmt) => `        ${str(stmt)}`), '']
    } else {
      methodLines = [`    async def ${vid}(${params ? signature(params) : "self, query: str = ''"}) -> str:`, `        ${pyStr(desc)}`, `        return "Tool ${str(tid)} is not yet configured in this runtime."`, '']
    }

    if (agentsUseTools) lines.push(`    @kernel_function(name=${repr(vid)}, description=${repr(desc)})`)
    lines.push(...methodLines)
  }

  lines.push('', '_TOOL_STUBS = _ToolStubs()')
  if (agentsUseTools) lines.push("_PLUGINS = KernelPlugin.from_object('tools', _TOOL_STUBS)")
  lines.push('')
  return (importLines.length ? `${importLines.join('\n')}\n\n` : '') + lines.join('\n')
}

// ─── Node functions ──────────────────────────────────────────────────────────

/** A body written without indentation, wrapped in an async node function. */
function asyncFn(label: string, vid: string, body: string): string {
  const indented = indentLines(splitLines(rstrip(body)))
  return `# ${str(label)}
async def node_${vid}(state: dict) -> dict:
${indented}
`
}

/** fail_branch of a node: where a failure goes and how often to try first. */
function failBranch(node: Node) {
  const branch = dictOr(node.fail_branch, 'fail_branch')
  const fb_target = get<unknown>(branch, 'target', '')
  const fb_retry = get<unknown>(dictOr(branch['retry'], 'retry'), 'max_attempts', 3)
  return { fb_target, fb_retry }
}

/** Any harness node needs the harness state, whatever harness_meta says. */
const usesHarness = (spec: RawSpec): boolean =>
  truthy(dictOr(spec['harness_meta'], 'harness_meta')['enabled']) || get<Node[]>(spec, 'nodes', []).some((n) => wiring.HARNESS_NODE_TYPES.has(n.type))

/** The gate call of a node that acts, in a flow with a control_state node; '' for any other. */
const gateCall = (node: Node, spec: RawSpec): string =>
  wiring.hasControlState(get<Node[]>(spec, 'nodes', [])) && wiring.acts(node) ? `_check_action(${repr(node.id)})\n` : ''

const NO_FUNCTION = new Set(['input', 'output', 'annotation', 'condition', 'parallel_fork', 'parallel_join'])

/** The async function for one node; null for the nodes the flow runner handles itself. */
function nodeFunction(node: Node, spec: RawSpec, contextMap: Map<unknown, unknown[]>, warnings: string[], extraToolImpls: Record<string, MafToolImpl>): string | null {
  const ntype: string = node.type
  const nid: string = node.id
  const vid = nodeNames(spec)(nid)
  const label = str(get(node, 'label', nid))

  const modelDefault = get<unknown>(dictOr(spec['model_defaults'], 'model_defaults'), 'model', 'gpt-4o-mini')
  const agents = agentsById(spec)
  const tools = dictOr(spec['tools'], 'tools')

  const ctx_sources = contextMap.get(nid) ?? []
  // the gate goes first: before a pause for approval, and outside a retry that would swallow it
  const ctx = (ctx_sources.length ? `${`# context_from: ${str(ctx_sources)}  (ADR-001 — shared state)`}\n` : '') + gateCall(node, spec)

  if (NO_FUNCTION.has(ntype)) return null

  if (ntype === 'llm_call') {
    const sys_p = get<unknown>(node, 'system_prompt', 'You are a helpful assistant.')
    const prompt_tmpl = get<unknown>(node, 'prompt_template', '{{$.state.input}}')
    const out_key = get<unknown>(node, 'output_key', null)
    const model = get<unknown>(node, 'model', modelDefault)
    const params = dictOr(node.model_params, 'model_params')
    const temp = get<unknown>(params, 'temperature', 0.7)
    const max_tok = get<unknown>(params, 'max_tokens', 1024)
    const { fb_target, fb_retry } = failBranch(node)

    if (!truthy(out_key)) warnings.push(`llm_call '${str(nid)}' has no output_key — result will be discarded (ADR-001)`)

    let ret = 'return {}'
    if (truthy(out_key) && truthy(node.structured_output)) ret = `try:
    import json as _json
    _resp_val = _json.loads(response) if isinstance(response, str) else response
except Exception:
    _resp_val = response
if isinstance(_resp_val, dict) and ${repr(out_key)} in _resp_val:
    _resp_val = _resp_val[${repr(out_key)}]
return {${repr(out_key)}: _resp_val}`
    else if (truthy(out_key)) ret = `return {${repr(out_key)}: response}`

    const coreLines: string[] = [
      `kernel = _make_kernel(${repr(model)})`,
      `prompt = _render(${pyStr(prompt_tmpl)}, state)`,
      'history = ChatHistory()',
      'history.add_message(ChatMessageContent(',
      `    role=AuthorRole.SYSTEM, content=${pyStr(sys_p)}))`,
      'history.add_message(ChatMessageContent(',
      '    role=AuthorRole.USER, content=prompt))',
      'svc = kernel.get_service()',
      'settings = svc.get_prompt_execution_settings_class()()',
      `settings.temperature = ${str(temp)}`,
      `settings.max_tokens  = ${str(max_tok)}`,
      'result  = await svc.get_chat_message_contents(history, settings=settings)',
      "response = str(result[0]) if result else ''",
      ret,
    ]
    if (!truthy(fb_target)) return asyncFn(label, vid, `${ctx}${coreLines.join('\n')}`)
    warnings.push(`llm_call '${str(nid)}': fail_branch.target='${str(fb_target)}' → retry wrapper emitted`)
    const inner = splitLines(coreLines.join('\n')).map((line) => `        ${line}`).join('\n')
    return asyncFn(label, vid, `${ctx}for _attempt in range(${str(fb_retry)}):
    try:
${inner}
    except Exception as _e:
        if _attempt == ${str(fb_retry)} - 1:
            err = RuntimeError(str(_e))
            err.fail_target = ${repr(fb_target)}  # type: ignore[attr-defined]
            raise err
return {}
`)
  }

  if (ntype === 'tool_invoke') {
    const tool_id = get<unknown>(node, 'tool_id', '')
    const input_map: unknown = node.input_map
    const output_map: unknown = node.output_map
    const { fb_target, fb_retry } = failBranch(node)

    const registered = hasOwn(tools, hashable(tool_id, 'tool_id'))
    const plugin_fn = registered ? `_TOOL_STUBS.${toolNames(spec)(tool_id)}` : 'None'
    const implemented = registered && (hasOwn(BUILTIN_TOOLS, tool_id) || hasOwn(extraToolImpls, tool_id))
    const params = registered && !implemented ? toolParams(spec, tool_id, tools[tool_id as string]) : null
    const pyName = (name: string) => params?.find((a) => a.name === name)?.py ?? name

    // input_map: parameter → state path (any other value is passed as it is)
    let in_expr: string
    if (isDict(input_map) && truthy(input_map)) {
      const args = Object.entries(input_map).map(([name, from]) => {
        if (typeof from !== 'string' || !from.startsWith('$.')) return `${repr(pyName(name))}: ${repr(from)}`
        if (from.includes('[')) warnings.push(`tool_invoke '${str(nid)}': input_map '${name}' reads a list index, which the generated Python cannot; it will be None`)
        return `${repr(pyName(name))}: _resolve(state, ${repr(from)})`
      })
      in_expr = `{${args.join(', ')}}`
      if (implemented && Object.keys(input_map).some((name) => name !== 'query')) warnings.push(`tool_invoke '${str(nid)}': the implementation of '${str(tool_id)}' takes only 'query'`)
    } else if (truthy(input_map)) in_expr = repr(input_map)
    else if (params) in_expr = `{${params.map((a) => `${repr(a.py)}: state.get(${repr(a.name)})`).join(', ')}}`
    else in_expr = "{'query': str(state)}"

    // output_map: field of the tool's output → state key
    let out_expr = "{'result': result}"
    if (isDict(output_map) && truthy(output_map)) {
      const fields = Object.entries(output_map).map(([field, to]) => `${repr(str(to).replace(/^\$\.(state\.)?/, ''))}: _tool_field(result, ${repr(field)})`)
      out_expr = `{${fields.join(', ')}}`
    } else if (truthy(output_map)) out_expr = repr(output_map)

    if (!registered) warnings.push(`tool_invoke '${str(nid)}': tool_id='${str(tool_id)}' not in tools registry — stub emitted`)

    let body: string
    if (truthy(fb_target)) {
      warnings.push(`tool_invoke '${str(nid)}': fail_branch → '${str(fb_target)}', retry wrapper emitted`)
      body = `${ctx}for _attempt in range(${str(fb_retry)}):
    try:
        result = await ${plugin_fn}(**${in_expr})
        return ${out_expr}
    except Exception as _e:
        if _attempt == ${str(fb_retry)} - 1:
            err = RuntimeError(str(_e))
            err.fail_target = ${repr(fb_target)}  # type: ignore[attr-defined]
            raise err
return {}
`
    } else body = `${ctx}result = await ${plugin_fn}(**${in_expr})
return ${out_expr}
`
    return asyncFn(label, vid, body)
  }

  if (ntype === 'registered_node') {
    const lines = pythonNodeStep(
      node as Record<string, any>,
      (path) => `_resolve(state, ${repr(path)})`,
      (updates) => `return ${updates}`,
      (args) => `await asyncio.to_thread(call_node, ${args})`,
    )
    return asyncFn(label, vid, `${ctx}import asyncio\n${lines.join('\n')}\n`)
  }

  if (ntype === 'map_nodes') {
    const model = get<unknown>(dictOr(spec['model_defaults'], 'model_defaults'), 'model', 'gpt-4o-mini')
    const lines = pythonMapStep(node as Record<string, any>, {
      resolve: (path) => `_resolve(state, ${repr(path)})`,
      result: (updates) => `return ${updates}`,
      call: (args) => `await asyncio.to_thread(call_node, ${args})`,
      ask: ({ system, user, maxTokens, temperature }) => [
        `_kernel = _make_kernel(${repr(model)})`,
        '_history = ChatHistory()',
        `_history.add_message(ChatMessageContent(role=AuthorRole.SYSTEM, content=${pyStr(system)}))`,
        `_history.add_message(ChatMessageContent(role=AuthorRole.USER, content=${user}))`,
        '_service = _kernel.get_service()',
        '_settings = _service.get_prompt_execution_settings_class()()',
        `_settings.temperature = ${temperature}`,
        `_settings.max_tokens = ${maxTokens}`,
        '_reply = await _service.get_chat_message_contents(_history, settings=_settings)',
        "_text = str(_reply[0]) if _reply else ''",
      ],
    })
    return asyncFn(label, vid, `${ctx}import asyncio\n${lines.join('\n')}\n`)
  }

  if (ntype === 'transform') {
    const mode = get<unknown>(node, 'mode', 'mapping')
    const fn_ref = get<unknown>(node, 'fn_ref', '')
    const mapping: unknown = truthy(node.mapping) ? node.mapping : []

    let body: string
    if (mode === 'fn_ref' && truthy(fn_ref)) {
      const [module, fn] = refParts(fn_ref, 'transform')
      body = `${ctx}# fn_ref: ${str(fn_ref)}
import importlib
_mod  = importlib.import_module(${repr(module)})
_fn   = _mod.__dict__[${repr(fn)}]
_res  = _fn(dict(state))
return _res if isinstance(_res, dict) else {}
`
    } else if (truthy(mapping)) {
      const mapLines: string[] = [`${ctx}out: dict = {}`]
      for (const entry of iterate(mapping, 'mapping')) {
        const m = dict(entry, 'a mapping entry')
        const frm = get<unknown>(m, 'from', '')
        const to = get<unknown>(m, 'to', '')
        let to_k = to
        if (contains(to, '.')) to_k = text(to, 'a mapping target').split('.').pop()
        mapLines.push(`out[${repr(to_k)}] = _resolve(state, ${repr(frm)})`)
      }
      mapLines.push('return out')
      body = mapLines.join('\n')
    } else body = `${ctx}return {}  # no mapping defined`
    return asyncFn(label, vid, body)
  }

  if (ntype === 'hitl_breakpoint') {
    const prompt = get<unknown>(node, 'prompt', 'Please review and provide input.')
    const out_key: unknown = truthy(node.output_key) ? node.output_key : `${vid}_resume`
    const resume = dictOr(node.resume_schema, 'resume_schema')
    const fields = Object.keys(dictOr(resume['properties'], 'resume_schema.properties'))
    return asyncFn(label, vid, `${ctx}# HITL pause — raises _HitlPause; the runner marks the job as 'paused'.
# A resume runs the flow again with the answers given so far (_hitl_resume). Each pause, and each
# time round a loop, needs its own answer: a value already in state does not count.
# Full checkpoint-based resume (Dapr/SQLite) is a follow-up item.
answer = _ask_human(
    node_id=${repr(nid)},
    prompt=_render(${pyStr(prompt)}, state),
    fields=${repr(fields)},
)
return {${repr(out_key)}: answer}
`)
  }

  if (ntype === 'memory_read') {
    const store_id = get<unknown>(node, 'store_id', '')
    const mode = get<unknown>(node, 'retrieval_mode', 'key_value')
    const key_expr = get<unknown>(node, 'key_expr', '')
    const q_expr = get<unknown>(node, 'query_expr', '')
    const top_k = get<unknown>(node, 'top_k', 5)
    const min_sc = get<unknown>(node, 'min_score', null)
    const out_key = get<unknown>(node, 'output_key', 'retrieved')

    if (mode !== 'semantic') return asyncFn(label, vid, `${ctx}# memory_read: key-value from store ${repr(store_id)}
key   = _resolve(state, ${repr(key_expr)})
value = _store_get(${repr(store_id)}, key)
# Fall back to any value already in state (e.g. session_snapshot injected
# as an initial input) — prevents overwriting with None on every turn
# because the in-memory _STORES reset between executions.
if value is None:
    value = state.get(${repr(out_key)})
return {${repr(out_key)}: value}
`)

    const stores = dictOr(spec.memory_stores, 'memory_stores')
    const store = hasOwn(stores, hashable(store_id, 'store_id')) ? dict(stores[store_id as string], 'a memory store') : {}
    const backend = get<unknown>(store, 'backend', '')
    const emb_model = get<unknown>(store, 'embedding_model', 'nomic-embed-text')
    // float(min_sc)
    const min_sc_val = floatRepr(truthy(min_sc) ? Number(min_sc) : 0)
    if (backend === 'qdrant') return asyncFn(label, vid, `${ctx}# memory_read: semantic retrieval from Qdrant store ${repr(store_id)}
query = _resolve(state, ${repr(q_expr)})
results = _qdrant_search(
    query=str(query),
    collection=${repr(store_id)},
    embedding_model=${repr(emb_model)},
    top_k=${str(top_k)},
    min_score=${min_sc_val},
)
return {${repr(out_key)}: results}
`)
    const min_sc_comment = truthy(min_sc) ? `# filter: min_score=${str(min_sc)}
` : ''
    return asyncFn(label, vid, `${ctx}# memory_read: semantic — use SemanticTextMemory for production
query = _resolve(state, ${repr(q_expr)})
# TODO: replace with kernel-registered IMemoryStore:
#   results = await memory.search(${repr(store_id)}, str(query), limit=${str(top_k)})
${min_sc_comment}results = _store_get(${repr(store_id)}, str(query))
return {${repr(out_key)}: results}
`)
  }

  if (ntype === 'memory_write') {
    const store_id = get<unknown>(node, 'store_id', '')
    const key_expr = get<unknown>(node, 'key_expr', '')
    const val_expr = get<unknown>(node, 'value_expr', '')
    const tier = get<unknown>(node, 'tier', 'short')
    const overwrite = get<unknown>(node, 'write_mode', 'upsert') === 'overwrite'
    return asyncFn(label, vid, `${ctx}# memory_write: store=${repr(store_id)}, tier=${repr(tier)} (ADR-001 RFC-2)
key   = _resolve(state, ${repr(key_expr)})
value = _resolve(state, ${repr(val_expr)})
_store_set(${repr(store_id)}, key, value, overwrite=${str(overwrite)})
return {}
`)
  }

  if (ntype === 'agent_role') {
    const cfg = dictOr(node.config, 'config')
    const agent_ref = get<unknown>(cfg, 'agent_ref', '')
    const task_desc = get<unknown>(cfg, 'task_description', 'Complete the task.')
    const expected = get<unknown>(cfg, 'expected_output', '')
    const out_field = get<unknown>(cfg, 'output_field', `${vid}_result`)
    const mem_acc = get<unknown>(cfg, 'memory_access', 'isolated')
    const tool_appr = get<unknown>(cfg, 'tool_approval', 'auto')

    const agent = agentFor(agents, agent_ref)
    const model = get<unknown>(agent, 'model', modelDefault)
    const role = get<unknown>(agent, 'role', truthy(agent_ref) ? agent_ref : 'specialist')
    const backstory = get<unknown>(agent, 'backstory', '')
    const goal = get<unknown>(agent, 'goal', '')
    const max_iter = get<unknown>(agent, 'max_iter', 10)
    const agentTools = registeredTools(agent, tools)

    let instructions: string = `You are ${str(role)}.`
    if (truthy(backstory)) instructions += ` ${str(backstory)}`
    if (truthy(goal)) instructions += `

Goal: ${str(goal)}`

    const plugin_line = agentTools.length ? "kernel.add_plugin(_PLUGINS, plugin_name='tools')" : '# No tools registered for this agent'

    let hitl_lines = ''
    if (tool_appr === 'human') {
      const approval = 'Approve tool calls for agent ' + text(agent_ref, 'agent_ref') + '?'
      // only a clear yes lets the agent run; the canvas sends every field as text
      hitl_lines = `# tool_approval=human — pause for approval before tool calls (ADR-001 Q29)
_approval = _ask_human(
    node_id=${repr(nid)},
    prompt=${pyStr(approval)},
    fields=['approved'],
)
_approved = _approval.get('approved') if isinstance(_approval, dict) else None
if str(_approved).strip().lower() not in ('true', 'yes'):
    return {${repr(out_field)}: 'Tool call rejected by human reviewer.'}
`
    }

    let ctx_inject = ''
    let instructions_expr = pyStr(instructions)
    if (ctx_sources.length) {
      const outputKeys = new Map<unknown, unknown>(
        get<Node[]>(spec, 'nodes', []).map((n) => {
          const field = dictOr(n.config, 'config')['output_field']
          return [n.id, truthy(field) ? field : get<unknown>(n, 'output_key', null)]
        }),
      )
      ctx_inject = `_ctx_parts = []
`
      for (const source of ctx_sources) {
        const key = outputKeys.get(hashable(source, 'a context source'))
        if (!truthy(key)) continue
        const src_key = text(key, 'an output key')
        ctx_inject += `if state.get(${repr(src_key)}): _ctx_parts.append(${repr(`${src_key}: `)} + str(state[${repr(src_key)}]))
`
      }
      ctx_inject += `_ctx_str = ('\\n\\nContext from prior steps:\\n' + '\\n\\n'.join(_ctx_parts)) if _ctx_parts else ''
`
      instructions_expr = `${pyStr(instructions)} + _ctx_str`
    }

    const name = truthy(agent_ref) ? safeId(agent_ref) : safeId(nid)
    return asyncFn(label, vid, `${ctx}# agent_role → ChatCompletionAgent  (MAF native — ADR-001 Q10)
# agent_ref=${repr(agent_ref)}, memory_access=${repr(mem_acc)}
# max_iter=${str(max_iter)}  expected_output: ${repr(expected)}
${hitl_lines}kernel = _make_kernel(${repr(model)})
${plugin_line}
${ctx_inject}agent = ChatCompletionAgent(
    kernel=kernel,
    name=${repr(name)},
    instructions=${instructions_expr},
)
task  = _render(${pyStr(task_desc)}, state)
history = ChatHistory()
history.add_user_message(task)
response_parts: list[str] = []
async def _collect_agent_msgs() -> None:
    async for msg in agent.invoke(history):
        # Only collect text from ASSISTANT messages — skip tool-call and tool-result frames
        _content = msg.content
        _stripped = _content.strip() if isinstance(_content, str) else ''
        # Some local models (e.g. qwen3) emit tool calls as JSON text rather
        # than via the API function-call mechanism. Detect and skip those frames.
        _is_tool_json = (
            _stripped.startswith('{')
            and ('"function_name"' in _stripped or '"arguments"' in _stripped
                 or '"tool_name"' in _stripped)
        )
        if (msg.role == AuthorRole.ASSISTANT
                and isinstance(_content, str) and _stripped
                and not _content.startswith('Tool Calls:')
                and not _is_tool_json):
            response_parts.append(_content)
_sk_timeout = float(os.environ.get('MAF_SK_TIMEOUT', '300'))
try:
    await asyncio.wait_for(_collect_agent_msgs(), timeout=_sk_timeout)
except Exception:
    pass  # timeout or tool error — fall through to direct LLM fallback
final = response_parts[-1] if response_parts else ''

# Fallback: if the agent loop timed out, hit a tool error, or produced no text
# (e.g. local model only emitted tool-call frames), re-invoke directly — no tools.
if not final:
    _fb_kernel = _make_kernel(${repr(model)})
    _fb_history = ChatHistory()
    _fb_history.add_message(ChatMessageContent(
        role=AuthorRole.SYSTEM, content=${instructions_expr}))
    _fb_history.add_user_message(task)
    _fb_svc = _fb_kernel.get_service()
    _fb_settings = _fb_svc.get_prompt_execution_settings_class()()
    _fb_settings.temperature = 0.4
    _fb_settings.max_tokens = 1024
    try:
        _fb_result = await asyncio.wait_for(
            _fb_svc.get_chat_message_contents(_fb_history, settings=_fb_settings),
            timeout=_sk_timeout)
        final = str(_fb_result[0]) if _fb_result else ''
    except Exception:
        final = ''

return {${repr(out_field)}: final}
`)
  }

  if (ntype === 'agent_debate') {
    const cfg = dictOr(node.config, 'config')
    const refsValue: unknown = cfg['agents']
    const a_refs = listOr(refsValue, 'agents')
    const max_rounds = get<unknown>(cfg, 'max_rounds', 10)
    const term_cond = get<unknown>(dictOr(cfg['termination_condition'], 'termination_condition'), 'expr', '')
    const out_field = get<unknown>(cfg, 'output_field', 'debate_transcript')
    const init_msg = get<unknown>(cfg, 'initial_message', '{{$.state.input}}')
    const speaker_sel = get<unknown>(cfg, 'speaker_selection', 'round_robin')
    const allow_repeat = get<unknown>(cfg, 'allow_repeat_speaker', false)

    let term_keyword = 'VERDICT'
    if (truthy(term_cond) && contains(term_cond, ' contains ')) {
      const parts = text(term_cond, 'termination_condition.expr').split(' contains ')
      term_keyword = strip(parts[parts.length - 1] as string).replace(/^['"]+/, '').replace(/['"]+$/, '')
    }

    // an agent listed twice is declared once
    const members = [...new Set(a_refs)]
    const agentName = uniqueNames(members, safeId)
    const agentDecls: string[] = []
    for (const ref of members) {
      const adef = agentFor(agents, ref)
      const model = get<unknown>(adef, 'model', modelDefault)
      const role = get<unknown>(adef, 'role', ref)
      const backstory = get<unknown>(adef, 'backstory', '')
      const goal = get<unknown>(adef, 'goal', '')
      let instructions: string = `You are ${str(role)}.`
      if (truthy(backstory)) instructions += ` ${str(backstory)}`
      if (truthy(goal)) instructions += `

Goal: ${str(goal)}`
      const vid_ref = agentName(ref)
      agentDecls.push(`${vid_ref}_kernel = _make_kernel(${repr(model)})
${vid_ref}_agent  = ChatCompletionAgent(
    kernel=${vid_ref}_kernel,
    name=${repr(vid_ref)},
    instructions=${pyStr(instructions)},
)`)
    }

    const agents_list = members.map((r) => `${agentName(r)}_agent`).join(', ')
    // by convention the last agent judges
    if (a_refs.length && isDict(refsValue)) fail('agents must be a list')
    const last: unknown = a_refs.length ? a_refs[a_refs.length - 1] : ''
    const term_agent_var = truthy(last) ? `${agentName(last)}_agent` : 'None'
    const term_kernel_var = truthy(last) ? `${agentName(last)}_kernel` : 'None'

    warnings.push(`agent_debate '${str(nid)}': AgentGroupChat — NATIVE MAF mapping (ADR-001 Q11, compare: LG/CR/MA synthesise this as a loop)`)

    const body = `${ctx}# agent_debate → AgentGroupChat  (MAF native — ADR-001 Q11)
# This is the only adapter where agent_debate maps natively.
# speaker_selection=${repr(speaker_sel)}, allow_repeat=${str(allow_repeat)}
# max_rounds=${str(max_rounds)}, termination_keyword=${repr(term_keyword)}
` + agentDecls.join('\n') + '\n' + `termination_fn = KernelFunctionFromPrompt(
    function_name='check_termination',
    prompt=(
        'Reply YES if this message signals the debate is concluded '
        '(look for the word "' + ${repr(term_keyword)} + '"), otherwise NO.'
        ' Message: {{$message}}'
    ),
)
termination = _LatestMessageTermination(
    agents=[${term_agent_var}],
    function=termination_fn,
    kernel=${term_kernel_var},
    result_parser=lambda r: 'yes' in str(r).lower(),
    maximum_iterations=${str(max_rounds)},
)
group_chat = AgentGroupChat(
    agents=[${agents_list}],
    termination_strategy=termination,
)
# the group chat drops an empty message, and an agent cannot speak to an empty history
opening = _render(${pyStr(init_msg)}, state).strip() or 'Begin the discussion.'
await group_chat.add_chat_message(
    ChatMessageContent(role=AuthorRole.USER, content=opening)
)
transcript: list[str] = []
async for msg in group_chat.invoke():
    transcript.append(f'[{msg.name}]: {msg.content}')
return {${repr(out_field)}: chr(10).join(transcript)}
`
    return asyncFn(label, vid, body)
  }

  if (ntype === 'subgraph') {
    const flow_ref = get<unknown>(node, 'flow_ref', '')
    const input_map: unknown = node.input_map
    warnings.push(`subgraph '${str(nid)}': compile flow_ref=${repr(flow_ref)} separately and call its run_flow() function`)
    const in_expr = truthy(input_map) ? repr(input_map) : 'dict(state)'
    const notWired = `Subgraph ${str(flow_ref)} not wired — see comment above`
    return asyncFn(label, vid, `${ctx}# subgraph: flow_ref=${repr(flow_ref)}
# from ${safeId(flow_ref)}_flow import run_flow as _sub_run
# return _sub_run(${in_expr})
raise NotImplementedError(${pyStr(notWired)})
`)
  }

  if (hasOwn(HARNESS, ntype)) {
    const body = `${ctx}# harness node: ${str(ntype)}
` + harnessStep(node, spec, modelDefault)
    return asyncFn(`Harness: ${str(label)} (${str(ntype)})`, vid, body)
  }

  warnings.push(`Unknown node type '${str(ntype)}' for '${str(nid)}' — stub node emitted`)
  const body = `${ctx}return {}  # stub for unsupported type '${str(ntype)}'
`
  return asyncFn(`${str(label)} (${str(ntype)})`, vid, body)
}

// ─── Condition router ────────────────────────────────────────────────────────

const OPERATORS: Record<string, string> = { eq: '==', neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=', contains: 'in', exists: 'is not None' }
const resolveCall = (path: string) => `_resolve(state, ${repr(path)})`

function branchCondition(branch: Dict): string {
  const cond = dictOr(branch['condition'], 'a branch condition')
  const expr = get<unknown>(cond, 'expr', '')
  const op = hashable(get<unknown>(cond, 'op', 'eq'), 'op')
  const value = get<unknown>(cond, 'value', '')
  const py_op = hasOwn(OPERATORS, op) ? (OPERATORS[op as string] as string) : '=='
  if (!truthy(expr)) return 'True'
  const source = text(expr, 'a condition expression')

  const parsed = parseExpression(source)
  if (!parsed) return 'True'
  if (parsed.kind !== 'path') return toPython(parsed, resolveCall)
  // a path alone is compared with op and value; with neither, it is true when the value is
  const lhs = resolveCall(parsed.text)
  if (!hasOwn(cond, 'op') && !hasOwn(cond, 'value')) return lhs
  if (op === 'exists') return `${lhs} is not None`
  if (op === 'contains') return `${repr(value)} in (${lhs} or '')`
  if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') return `(lambda _v: _v is not None and _v ${py_op} ${repr(value)})(${lhs})`
  return `${lhs} ${py_op} ${repr(value)}`
}

function conditionRouter(node: Node, nodeName: (id: unknown) => string): string {
  const nid: string = node.id
  const vid = nodeName(nid)
  const branches = listOr(node.branches, 'branches')
  const def = get<unknown>(node, 'default_target', '')
  const label = get<unknown>(node, 'label', nid)

  const lines: string[] = [`# ${str(label)} — condition router`, `def route_${vid}(state: dict) -> str:`]
  for (const entry of branches) {
    const branch = dict(entry, 'a branch')
    const target = get<unknown>(branch, 'target', '')
    const py_cond = branchCondition(branch)
    lines.push(`    if ${py_cond}:`, `        return ${repr(nodeName(target))}`)
  }
  lines.push(truthy(def) ? `    return ${repr(nodeName(def))}  # default_target` : "    return '__end__'", '')
  return lines.join('\n')
}

// ─── Flow runner ─────────────────────────────────────────────────────────────

// as LangGraph's default recursion limit, a loop that never leaves is stopped
const MAX_RUNS_OF_A_STEP = 25

function flowRunner(spec: RawSpec, warnings: string[], routes: Map<string, string>): string {
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<Dict[]>(spec, 'edges', [])
  const { byId, fwd, bwd } = buildAdjacency(nodes, edges)
  const next = (id: unknown): string[] => fwd.get(hashable(id, 'a node reference')) ?? []

  const parallel = new Map<string, string[]>(nodes.filter((n) => n.type === 'parallel_fork').map((n) => [n.id, next(n.id)]))
  const joins = nodes.filter((n) => n.type === 'parallel_join').map((n) => n.id as string)
  const forkToJoin = new Map<string, string>()
  for (const [fork, branches] of parallel) {
    const join = joins.find((j) => (bwd.get(j) ?? []).some((p) => branches.includes(p) || p === fork))
    if (join !== undefined) forkToJoin.set(fork, join)
  }

  const lines: string[] = ['# ─── Flow runner ─────────────────────────────────────────────────────────────', '', 'async def _run_flow_async(', '    inputs:        dict,', '    on_node_start: Optional[Callable] = None,', '    on_node_done:  Optional[Callable] = None,', '    _hitl_resume:  Optional[dict]     = None,', '    on_node_error: Optional[Callable] = None,', ') -> dict:', '    """Execute all flow nodes in topological order, emitting timing callbacks."""', '    state = dict(inputs)', "    # _hitl_resume: a pause node's id to the list of a person's answers, one for each time it asked.", '    if any(not isinstance(a, list) for a in (_hitl_resume or {}).values()):', '        raise TypeError("_hitl_resume maps a pause node\'s id to the list of its answers")', "    _HITL.set({'answers': _hitl_resume or {}, 'asked': {}})", ...(usesHarness(spec) ? ['    _new_harness_state()'] : []), '']
  const nodeName = nodeNames(spec)
  const visited = new Set<unknown>()

  function joinLines(node: Node): string[] {
    const out_key = get<unknown>(node, 'output_key', null)
    const reducer = get<unknown>(node, 'join_reducer', 'merge')
    const join_fn_ref = get<unknown>(node, 'join_fn_ref', '')
    const out = [`    # parallel_join: reducer=${repr(reducer)}`]
    let merged: string
    if (reducer === 'fn_ref' && truthy(join_fn_ref)) {
      const [module, fn] = refParts(join_fn_ref, 'join')
      const gate = gateCall(node, spec)
      if (gate) out.push(`    ${gate.trimEnd()}`)
      out.push('    import importlib as _ilib', `    _join_fn = _ilib.import_module(${repr(module)}).__dict__[${repr(fn)}]`)
      merged = '_join_fn(list(state.values()))'
    } else if (reducer === 'append') merged = '[v for v in state.values() if v is not None]'
    else merged = 'dict(state)'
    // without an output_key the branches are already merged into state
    out.push(truthy(out_key) ? `    state = {**state, ${repr(out_key)}: ${merged}}` : '    # (no output_key — branch results already in state)')
    return out
  }

  /** The steps an edge to `id` leads to: a note passes it on, and the output (or no such node) ends the path. */
  function stepsAt(id: unknown, passed = new Set<unknown>()): string[] {
    const type = byId.get(hashable(id, 'a node reference') as string)?.type
    if (type === undefined || type === 'output' || passed.has(id)) return []
    if (type !== 'annotation' && type !== 'input') return [id as string]
    passed.add(id)
    return next(id).flatMap((t) => stepsAt(t, passed))
  }

  // node id → its fail_branch target, for the nodes whose target is part of the graph
  const failTargets = new Map<string, string>()
  for (const n of nodes) {
    if (n.type !== 'llm_call' && n.type !== 'tool_invoke') continue
    const { fb_target } = failBranch(n)
    if (!truthy(fb_target)) continue
    const type = byId.get(hashable(fb_target, 'a fail_branch target') as string)?.type
    if (type !== undefined && type !== 'input') failTargets.set(n.id, fb_target as string)
    else warnings.push(`${n.type} '${str(n.id)}': fail_branch.target='${str(fb_target)}' is not part of the graph — the error is raised`)
  }
  /** The steps a failed node goes to, instead of those after it. */
  const onFailure = (id: string): string[] => (failTargets.has(id) ? stepsAt(failTargets.get(id)) : [])

  /**
   * Whether the plain walk, which writes the steps once in a fixed order, runs everything: each fork's branches are
   * single steps that lead to its join, or end there.
   */
  function forksAreFlat(): boolean {
    return [...parallel].every(([fork, branches]) => {
      const join = forkToJoin.get(fork)
      if (join !== undefined && !(bwd.get(join) ?? []).every((p) => branches.includes(p))) return false
      return branches.every((b) => {
        const type = byId.get(b)?.type
        return type !== undefined && !NO_FUNCTION.has(type) && next(b).flatMap((t) => stepsAt(t)).every((t) => t === join)
      })
    })
  }

  /** What may run after a step. A condition's own edges do not count: its branches say where it leads. */
  function after(id: string): string[] {
    const node = byId.get(id) as Node
    if (node.type !== 'condition') return next(id).flatMap((t) => stepsAt(t))
    const targets: unknown[] = listOr(node.branches, 'branches').map((b) => get<unknown>(dict(b, 'a branch'), 'target', ''))
    const def = get<unknown>(node, 'default_target', '')
    if (truthy(def)) targets.push(def)
    return [...new Set(targets)].filter(truthy).flatMap((t) => stepsAt(t))
  }

  /**
   * For a flow with conditions or a fail_branch, where which steps run is only known as it runs, and for forks whose
   * branches have more than one step: the runner follows the edges. Each step is placed before every step it leads to
   * (loops aside), so a step where paths meet runs after all of them.
   */
  function followEdges(inputId: string): void {
    const entry = next(inputId).flatMap((t) => stepsAt(t))
    const order: string[] = []
    const seen = new Set<string>()
    const place = (id: string): void => {
      if (seen.has(id)) return
      seen.add(id)
      for (const t of [...after(id), ...onFailure(id)].reverse()) place(t)
      order.unshift(id)
    }
    for (const id of [...entry].reverse()) place(id)
    for (const id of order) visited.add(id)
    if (!order.length) return

    const set = (ids: string[]) => (ids.length ? `{${[...new Set(ids)].map(repr).join(', ')}}` : '')
    const makeDue = (ids: string[], indent: string) => (ids.length ? [`${indent}_due |= ${set(ids)}`] : [])
    const run = (id: string) =>
      `_exec_node(${repr(id)}, node_${nodeName(id)}, state, on_node_start, on_node_done${failTargets.has(id) ? ', _failed, on_node_error' : ''})`
    /** Once a node with a fail_branch has run: what is due depends on whether it failed. */
    const followFailable = (id: string): string[] => [
      `            if ${repr(id)} in _failed:  # fail_branch`,
      `                _failed.remove(${repr(id)})`,
      ...makeDue(onFailure(id), '                '),
      ...(after(id).length ? ['            else:', ...makeDue(after(id), '                ')] : []),
    ]

    lines.push(
      '    # The runner follows the edges as it runs: of the steps that are due, the one earliest in the flow goes next.',
      '    # An edge back to an earlier step runs it, and what follows, again.',
      `    _order = [${order.map(repr).join(', ')}]`,
      `    _due = ${set(entry)}`,
      '    _runs: dict = {}',
      ...(failTargets.size ? ['    _failed: set = set()  # the nodes whose fail_branch is to be taken'] : []),
      '    while _due:',
      '        _node = min(_due, key=_order.index)',
      '        _due.remove(_node)',
      '        _runs[_node] = _runs.get(_node, 0) + 1',
      `        if _runs[_node] > ${MAX_RUNS_OF_A_STEP}:`,
      `            raise RuntimeError(f'step {_node} ran ${MAX_RUNS_OF_A_STEP} times: the flow loops without end')`,
    )
    order.forEach((id, i) => {
      const node = byId.get(id) as Node
      lines.push(`        ${i ? 'elif' : 'if'} _node == ${repr(id)}:`)
      if (node.type === 'condition') {
        const vid = nodeName(id)
        lines.push(`            _route_${vid} = route_${vid}(state)`)
        const targets: unknown[] = listOr(node.branches, 'branches').map((b) => get<unknown>(b as Dict, 'target', ''))
        const def = get<unknown>(node, 'default_target', '')
        if (truthy(def)) targets.push(def)
        let word = 'if'
        for (const target of new Set(targets.filter(truthy))) {
          const steps = stepsAt(target)
          if (!steps.length) continue
          lines.push(`            ${word} _route_${vid} == ${repr(nodeName(target))}:`, ...makeDue(steps, '                '))
          word = 'elif'
        }
      } else if (node.type === 'parallel_fork') {
        const branches = after(id)
        const plain = [...new Set(branches)].filter((b) => !['condition', 'parallel_fork', 'parallel_join'].includes((byId.get(b) as Node).type))
        const others = branches.filter((b) => !plain.includes(b))
        if (plain.length) {
          lines.push(
            `            # parallel_fork → asyncio.gather for branches: ${str(plain)}`,
            `            _par_results = await asyncio.gather(${plain.map(run).join(', ')})`,
            '            for _r in _par_results:',
            '                state = {**state, **_r}',
          )
        } else if (!others.length) lines.push('            pass')
        lines.push(...makeDue([...plain.filter((b) => !failTargets.has(b)).flatMap(after), ...others], '            '))
        for (const b of plain.filter((p) => failTargets.has(p))) lines.push(...followFailable(b))
      } else if (node.type === 'parallel_join') {
        lines.push(...joinLines(node).map((line) => `        ${line}`), ...makeDue(after(id), '            '))
      } else {
        lines.push(`            state = {**state, **(await ${run(id)})}`, ...(failTargets.has(id) ? followFailable(id) : makeDue(after(id), '            ')))
      }
    })
    lines.push('')
  }

  function walk(nid: string): void {
    if (visited.has(nid)) return
    const node = byId.get(nid)
    if (!node) return
    const ntype: string = node.type
    const vid = nodeName(nid)

    if (ntype === 'input' || ntype === 'annotation') {
      visited.add(nid)
      for (const s of next(nid)) walk(s)
      return
    }
    if (ntype === 'output') {
      visited.add(nid)
      return
    }
    if (ntype === 'parallel_fork') {
      visited.add(nid)
      const branch_ids = parallel.get(nid) ?? []
      const calls = branch_ids.map((bid) => `_exec_node(${repr(bid)}, node_${nodeName(bid)}, state, on_node_start, on_node_done)`).join(', ')
      lines.push(`    # parallel_fork → asyncio.gather for branches: ${str(branch_ids)}`, `    _par_results = await asyncio.gather(${calls})`, '    for _r in _par_results:', '        state = {**state, **_r}', '')
      for (const bid of branch_ids) visited.add(bid)
      const join = forkToJoin.get(nid)
      if (join !== undefined) walk(join)
      return
    }
    if (ntype === 'parallel_join') {
      visited.add(nid)
      lines.push(...joinLines(node), '')
      for (const s of next(nid)) walk(s)
      return
    }
    visited.add(nid)
    lines.push(`    state = {**state, **(await _exec_node(${repr(nid)}, node_${vid}, state, on_node_start, on_node_done))}`)
    for (const s of next(nid)) walk(s)
  }

  const input = nodes.find((n) => n.type === 'input')
  if (!input) warnings.push('No input node found — flow runner may be empty')
  else if (nodes.some((n) => n.type === 'condition') || failTargets.size || !forksAreFlat()) followEdges(input.id)
  else for (const s of next(input.id)) walk(s)
  warnUnwiredRoutes(routes, visited as Set<unknown>, warnings)

  lines.push('', '    return state', '', '', 'def run_flow(inputs: dict, _hitl_resume: Optional[dict] = None) -> dict:', '    """Synchronous entry point — wraps the async runner."""', '    return asyncio.run(_run_flow_async(inputs, _hitl_resume=_hitl_resume))', '')
  return lines.join('\n')
}

function entrypoint(spec: RawSpec): string {
  const schema = dictOr(spec['state_schema'], 'state_schema')
  const required = listOr(schema['required'], 'state_schema.required')
  const props: unknown = truthy(schema['properties']) ? schema['properties'] : {}
  // a Map keeps the order of `required`, whatever the names are
  const example = new Map<unknown, string>()
  for (const field of required) {
    const all = dict(props, 'state_schema.properties')
    const name = hashable(field, 'a required field')
    const property = hasOwn(all, name) ? dict(all[name as string], 'a state property') : {}
    example.set(name, `<${str(get(property, 'type', 'str'))}>`)
  }
  return `# ─── Entry point ──────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import json as _json
    _inputs = ${repr(example)}
    print("Running flow with inputs:", _inputs)
    _result = run_flow(_inputs)
    print("Final state:", _json.dumps(_result, default=str, indent=2))
`
}

// ─── Public API ──────────────────────────────────────────────────────────────

/** `extraToolImpls` maps a tool id to its implementation, replacing a built-in one of the same id. */
export function compileMaf(input: RawSpec, extraToolImpls: Record<string, MafToolImpl> = {}, options: svc.HarnessOptions = {}): CompileResult {
  return svc.withHarnessMode(options.harnessNodes, () => compileMafIn(input, extraToolImpls))
}

function compileMafIn(input: RawSpec, extraToolImpls: Record<string, MafToolImpl>): CompileResult {
  checkShape(input)
  if (svc.serviceMode()) svc.checkServiceSupported(input)
  const spec = prepareForCodegen(svc.serviceMode() ? svc.forService(input) : input)
  const warnings: string[] = []
  if (!truthy(get<Node[]>(spec, 'nodes', []))) return { code: `# Empty spec — no nodes to compile.
`, warnings: [] }
  const { nodes, edges, routes } = conditionalEdgesAsNodes(get<Node[]>(spec, 'nodes', []), get<Dict[]>(spec, 'edges', []), warnings)
  const graphSpec: RawSpec = { ...spec, nodes, edges }

  const sorted = topoSort(nodes, edges)
  const contextMap = buildContextMap(edges)
  const parts = [
    header(spec),
    imports(spec),
    otelSetup(spec),
    helpers(spec),
    kernelFactory(spec),
    nodeTypes(spec).has('agent_debate') ? debateHelper : '',
    memoryStores(spec),
    toolStubs(graphSpec, extraToolImpls),
    hasOutputMap(spec) ? toolFieldHelper : '',
    usesHarness(graphSpec) ? harnessPreamble() : '',
    wiring.hasControlState(nodes)
      ? svc.serviceMode() ? svc.serviceActionGate('node_id: str', '_harness_run_of_flow()') : wiring.actionGate('node_id: str', 'harness_state()')
      : '',
  ]

  const nodeFunctions: string[] = ['# ─── Node functions ──────────────────────────────────────────────────────────', '']
  const nodeName = nodeNames(graphSpec)
  for (const node of sorted) {
    if (node.type === 'condition') {
      nodeFunctions.push(conditionRouter(node, nodeName))
    }
    const fn = nodeFunction(node, graphSpec, contextMap, warnings, extraToolImpls)
    if (fn) nodeFunctions.push(fn)
  }
  parts.push(nodeFunctions.join('\n'))
  parts.push(flowRunner(graphSpec, warnings, routes))
  parts.push(entrypoint(spec))

  return { code: parts.filter(Boolean).join('\n'), warnings }
}
